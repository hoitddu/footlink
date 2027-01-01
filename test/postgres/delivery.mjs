import assert from "node:assert/strict";
import { dispatchOne } from "../../scripts/alert-worker.mjs";
import { alertCopy } from "../../src/lib/alerts.ts";
import fixtures from "./fixtures.cjs";
const {clients,member,open,listing} = fixtures;
async function val(db, sql, ...args) {
  const result = await db.query("select "+sql+" as value",args);
  return result.rows[0].value;
}
const self = db=>val(db,"public.beta_alerts()");
const lease = (worker,day=5,month=20)=>val(worker,"public.worker_lease_alert($1,$2)",day,month);
const finish = (worker,job,result)=>val(worker,"public.worker_finish_alert($1,$2,$3)",job.id,job.lease,result);

// Run the production worker against real queue RPCs but no provider. Only a
// synthetic mailbox is used. This cannot establish phone delivery or latency.
async function rehearseDelivery(root,worker,ops) {
  const host=await member(root,"수신총무"), player=await member(root,"수신선수");
  for(const user of [host,player]) await val(user.db,"public.beta_alert_preference(true)");
  const client={
    async rpc(name,p) {
      if(name==="worker_lease_alert") return {data:await lease(worker,p.p_day,p.p_month)};
      assert.equal(name,"worker_finish_alert");
      return {data:await finish(worker,{id:p.p_id,lease:p.p_lease},p.p_result)};
    },
  };
  const attempts=()=>val(root,"(select count(*)::int from footlink_private.mail_budget)");
  const cap=(await attempts())+20; // Include attempts from the earlier queue checks.
  const config={day:cap,month:cap,from:"sender@example.invalid",key:"fixture"};
  const envelopes=[];
  const transport=async (_url,request)=>{
    envelopes.push({key:request.headers["Idempotency-Key"],...JSON.parse(request.body)});
    return Response.json({id:"simulated-"+envelopes.length});
  };
  const address=user=>user.uid+"@example.invalid";
  const mailboxes=new Map([[address(host),[]],[address(player),[]]]);
  const pending=async (user,kind)=>{
    const rows=(await self(user.db)).filter(row=>row.kind===kind);
    assert.equal(rows.length,1);
    return rows[0];
  };
  const ack=(user,id)=>val(user.db,"public.beta_ack_alert($1)",id);
  const readInApp=async (user,kind)=>{
    const row=await pending(user,kind);
    assert.equal(await ack(user,row.id),true);
  };
  const receive=async (user,kind)=>{
    const other=user===host?player:host;
    const row=await pending(user,kind);
    assert.equal(row.state,"queued");
    assert.equal(await dispatchOne(client,config,transport),"sent");
    const envelope=envelopes.at(-1);
    assert.equal(envelope.key,"footlink-"+row.id);
    assert.deepEqual(envelope.to,[address(user)]);
    assert.equal(envelope.text.split("\n")[0],alertCopy[kind]);
    // Transport acceptance leaves an outstanding notice until acknowledged.
    assert.equal((await pending(user,kind)).state,"sent");
    assert.equal(await ack(other,row.id),false);
    mailboxes.get(envelope.to[0]).push(envelope.text.split("\n")[0]);
    assert.equal(await ack(user,row.id),true);
    assert.equal(await ack(user,row.id),false);
    assert.equal((await self(user.db)).some(a=>a.id===row.id),false);
  };
  const apply=async i=>{
    const game=await val(host.db,"public.beta_publish($1)",{...listing,total_slots:1,
      start_at:new Date(Date.now()+(i+1)*3600000).toISOString()});
    const request=await val(player.db,"public.apply_to_match($1,1)",game);
    await readInApp(player,"receipt");
    return {game,request};
  };
  // Four delivery scenarios per round. Companion notices acknowledged in the
  // app first must not be delivered again by the worker.
  for(let i=0;i<5;i++) {
    const {game,request}=await apply(i);
    await receive(host,"apply");
    await val(host.db,"public.confirm_match_request($1)",request);
    await receive(player,"confirmed");
    await val(player.db,"public.request_match_cancellation($1)",request);
    await readInApp(player,"cancel_received");
    await receive(host,"cancel_request");
    await val(host.db,"public.cancel_entire_match($1)",game);
    await readInApp(host,"cancelled");
    await receive(player,"cancelled");
  }
  assert.deepEqual(mailboxes.get(address(host)),Array(5).fill([alertCopy.apply,alertCopy.cancel_request]).flat());
  assert.deepEqual(mailboxes.get(address(player)),Array(5).fill([alertCopy.confirmed,alertCopy.cancelled]).flat());
  assert.equal(new Set(envelopes.map(e=>e.key)).size,20);
  assert.equal(await attempts(),cap);
  console.log("PASS simulated transport only: 4 alert types x 5, two fixture mailboxes, separate acknowledgements");

  // Another confirmation remains queued with sending disabled or either
  // rolling budget exhausted. Neither condition spends another attempt.
  const {game,request}=await apply(5);
  await readInApp(host,"apply");
  await val(host.db,"public.confirm_match_request($1)",request);
  const confirmation=await pending(player,"confirmed");
  assert.equal(await dispatchOne(client,null,transport),"disabled");
  assert.equal(await dispatchOne(client,{...config,month:1000},transport),"idle");
  assert.equal(await dispatchOne(client,{...config,day:50},transport),"idle");
  assert.equal((await pending(player,"confirmed")).state,"queued");
  assert.equal(envelopes.length,20);
  assert.equal(await attempts(),cap);

  // Move only fixture budget timestamps outside both windows. Fail all
  // three attempts, then acknowledge manual follow-up as the operator.
  await root.query("update footlink_private.mail_budget set at=now()-interval '31 days 1 hour'");
  const keys=[];
  const offline=async (_url,request)=>{
    keys.push(request.headers["Idempotency-Key"]);
    return new Response(null,{status:503});
  };
  for(let i=1;i<=3;i++) {
    await root.query("update footlink_private.alerts set due=now() where id=$1",[confirmation.id]);
    assert.equal(await dispatchOne(client,config,offline),i<3?"retry":"failed");
    assert.equal((await pending(player,"confirmed")).state,i<3?"queued":"failed");
  }
  assert.equal(await dispatchOne(client,config,offline),"idle");
  assert.deepEqual(keys,Array(3).fill("footlink-"+confirmation.id));
  const inbox=()=>val(ops,"public.beta_alerts('operator')");
  assert.ok((await inbox()).some(a=>a.id===confirmation.id&&a.state==="failed"));
  assert.equal(await val(ops,"public.beta_ack_alert($1)",confirmation.id),true);
  assert.equal((await inbox()).some(a=>a.id===confirmation.id),false);
  assert.equal(await val(root,`(select attempts=3 and sent_at is null and verified_by=$2
    from footlink_private.alerts where id=$1)`,confirmation.id,await val(ops,"auth.uid()")),true);
  assert.equal(await val(root,"(select status from public.match_requests where id=$1)",request),"confirmed");
  assert.equal(await val(root,"(select remaining_slots from public.matches where id=$1)",game),0);
  console.log("PASS disabled worker, 24h/31d caps, three simulated failures, operator handoff, confirmed seat preserved");
}
try {
  const root=await open(), worker=await open(), other=await open(), guest=await open();
  await worker.query("set role service_role");
  await other.query("set role service_role");
  await guest.query("set role anon");
  const {db:host}=await member(root,"모집인");
  const {db:player}=await member(root,"참가인");
  const {db:ops,uid}=await member(root,"운영인");
  await root.query("insert into footlink_private.operators values($1)",[uid]);
  const match = await val(host,"public.beta_publish($1)",{...listing,start_at:new Date(Date.now()+3600000).toISOString(),total_slots:1});
  const apply = ()=>val(player,"public.apply_to_match($1,1,1,null)",match);
  assert.equal(await val(guest,"public.count_discovery('closed')"),true);
  assert.equal(await val(guest,"public.count_discovery('not-a-category')"),false);
  assert.equal((await val(ops,"public.beta_dashboard()")).stats.discovery_closed,1);
  for(const db of [host,player,guest]) {
    await assert.rejects(lease(db),{code:"42501"});
    await assert.rejects(db.query("select * from footlink_private.alerts"),{code:"42501"});
  }
  await assert.rejects(val(player,"public.beta_alerts('operator')"),{message:"FORBIDDEN"});
  assert.equal(await val(host,"public.beta_alert_preference()"),false);
  await val(player,"public.beta_alert_preference(true)");
  await player.query("begin");
  await apply();
  await player.query("rollback");
  assert.equal((await self(player)).length,0);
  const request = await apply();
  assert.equal(await apply(),request);
  const [a] = await self(host);
  assert.equal(a.state,"manual");
  assert.equal(await val(player,"public.beta_ack_alert($1)",a.id),false);
  assert.equal((await self(player)).length,1);
  const leased=(await Promise.all([lease(worker),lease(other)])).filter(Boolean);
  assert.equal(leased.length,1);
  const job=leased[0];
  assert.equal(job.kind,"receipt");
  assert.equal(await finish(worker,job,"retry"),true);
  assert.equal(await finish(worker,job,"sent"),false);
  await root.query("update footlink_private.alerts set due=now()");
  assert.equal(await lease(worker,1),null);
  assert.equal(await lease(worker,3,1),null);
  const retry=await lease(worker);
  assert.equal(job.id,retry.id);
  assert.notEqual(job.lease,retry.lease);
  assert.equal(await finish(worker,retry,"sent"),true);
  assert.equal((await self(player))[0].state,"sent");
  assert.equal(await val(player,"public.beta_ack_alert($1)",job.id),true);
  assert.equal((await self(player)).length,0);
  await val(host,"public.confirm_match_request($1)",request);
  assert.equal((await val(host,"public.beta_alerts('host')"))[0].kind,"confirmed");
  assert.equal((await self(player))[0].state,"queued");
  await val(player,"public.beta_alert_preference(false)");
  assert.equal(await lease(worker),null);
  assert.equal((await self(player))[0].state,"manual");
  await val(player,"public.request_match_cancellation($1)",request);
  assert.equal((await val(ops,"public.beta_alerts('operator')")).some(item=>item.escalate),true);
  const notice = (await self(host)).find(item => item.kind === "cancel_request");
  assert.equal(await val(host,"public.beta_ack_alert($1)",notice.id),true);
  // Acknowledging delivery does not resolve the urgent cancellation itself.
  assert.equal((await val(ops,"public.beta_dashboard()")).cancellations[0].escalate,true);
  await val(host,"public.cancel_match_request_confirmation($1)",request);
  assert.deepEqual((await val(ops,"public.beta_dashboard()")).cancellations,[]);
  assert.deepEqual((await self(player)).map(a=>a.kind),["cancel_approved"]);
  const second=await apply();
  await val(host,"public.confirm_match_request($1)",second);
  await root.query("insert into footlink_private.holds(match_id) values($1)",[match]);
  assert.equal((await self(player))[0].kind,"hold");
  assert.equal((await val(host,"public.beta_alerts('host')")).length,0);
  await root.query("delete from footlink_private.holds where match_id=$1",[match]);
  assert.equal((await self(player))[0].kind,"resume");
  await val(host,"public.cancel_entire_match($1)",match);
  assert.deepEqual((await self(player)).map(a=>a.kind),["cancelled"]);
  assert.equal(await val(ops,"public.beta_ack_alert($1)",(await self(player))[0].id),true);
  assert.equal((await self(player)).length,0);
  console.log("PASS opt-in alerts, rollback, role boundaries, competing leases, cap, retry, acknowledgements, suppression and safety notices");
  await rehearseDelivery(root,worker,ops);
} finally {
  await Promise.all(clients.map(c=>c.end()));
}
