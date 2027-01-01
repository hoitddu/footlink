import assert from "node:assert/strict";
import fixtures from "./fixtures.cjs";
const {clients,member,open,listing} = fixtures;
async function val(db, sql, ...args) {
  const result = await db.query("select "+sql+" as value",args);
  return result.rows[0].value;
}
const self = db=>val(db,"public.beta_alerts()");
const lease = (worker,day=5,month=20)=>val(worker,"public.worker_lease_alert($1,$2)",day,month);
const finish = (worker,job,result)=>val(worker,"public.worker_finish_alert($1,$2,$3)",job.id,job.lease,result);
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
} finally {
  await Promise.all(clients.map(c=>c.end()));
}
