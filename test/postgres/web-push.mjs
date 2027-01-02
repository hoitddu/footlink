// Disposable cluster only. The fake pg_net records each row locally, and the
// fake Vault stores only inert fixture strings. No real endpoints are called.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { clients, open, member, listing } = fixtures;
const value = async (db, sql, ...args) => (await db.query("select " + sql + " as result",args)).rows[0].result;
const denied = action => assert.rejects(action,{code:"42501"});
const appKeys = { publicKey:"B"+"p".repeat(86), privateKey:"s".repeat(43) };
const auth = "m".repeat(22), key = "B"+"k".repeat(86);
const endpoint = n => "https://web.push.apple.com/fixture-only-"+n;
const settings = (db,action,n=1) => value(db,"public.push_settings($1,$2,$3,$4)",action,endpoint(n),key,auth);
const worker = (db,action,ticket,result=null) => value(db,"public.footlink_push_worker($1,$2,$3)",action,ticket,result);
const on = {subscribed:true}, off = {subscribed:false};
const project = "f".repeat(20);
async function session(root,db,uid) {
  const sid = randomUUID();
  await root.query("insert into auth.sessions values($1,$2,null)",[sid,uid]);
  await db.query("set role authenticated");
  await value(db,"set_config('request.jwt.claim.sub',$1,false)",uid);
  await value(db,"set_config('request.jwt.claims',$1,false)",JSON.stringify({session_id:sid}));
  return sid;
}

try {
  const root = await open();
  // Refuse to use an installed extension, even in an otherwise disposable cluster.
  assert.equal(await value(root,"to_regnamespace('net')"),null);
  assert.equal(await value(root,"to_regnamespace('vault')"),null);
  await root.query(`
    create schema net;
    create table net.requests(id bigserial primary key,url text,body jsonb,params jsonb,headers jsonb,timeout_ms int);
    create function net.http_post(url text,body jsonb,params jsonb default '{}',
      headers jsonb default '{}',timeout_milliseconds int default 1000) returns bigint language sql as $$
      insert into net.requests(url,body,params,headers,timeout_ms) values($1,$2,$3,$4,$5) returning id;
    $$;
    create schema vault;
    create table vault.decrypted_secrets(id uuid primary key default gen_random_uuid(),decrypted_secret text);
    create function vault.create_secret(text,text,text) returns uuid language sql as $$
      insert into vault.decrypted_secrets(decrypted_secret) values($1) returning id;
    $$;
  `);
  const count = () => value(root,"(select count(*)::int from net.requests)");
  const latest = () => value(root,"(select body->>'ticket' from net.requests order by id desc limit 1)");
  const start = () => value(root,"footlink_private.start_push($1)",project);
  const [anon, service, otherWorker, sibling] = await Promise.all([open(),open(),open(),open()]);
  await anon.query("set role anon");
  for (const db of [service,otherWorker]) await db.query("set role service_role");
  const claim = t => worker(service,"claim",t);
  const finish = (t,status) => worker(service,"finish",t,{status});
  const host = await member(root,"격리총무"), player = await member(root,"격리선수");
  const sid = await session(root,host.db,host.uid);
  await session(root,player.db,player.uid);
  await session(root,sibling,host.uid);
  const alert = async (kind="confirmed",state="manual",db=root) =>
    (await db.query("insert into footlink_private.alerts(recipient,kind,state) values($1,$2,$3) returning id",
      [host.uid,kind,state])).rows[0].id;
  const pending = async () => {
    const before = await count();
    await alert();
    assert.equal(await count(),before+1);
    return latest();
  };
  for (const db of [anon,host.db,service]) {
    for (const table of ["push_config","push_devices","push_jobs"]) {
      await denied(db.query("select * from footlink_private."+table));
    }
    await denied(value(db,"footlink_private.start_push($1)",project));
    await denied(value(db,"footlink_private.push_schedule('init',null,null)"));
    await denied(value(db,"footlink_private.push_allowed($1,$2)",host.uid,sid));
  }
  for (const db of [anon,service]) await denied(settings(db,"key"));
  for (const db of [anon,host.db]) await denied(worker(db,"claim",randomUUID()));
  assert.deepEqual(await settings(host.db,"key"),{publicKey:null});
  await assert.rejects(settings(host.db,"subscribe"),/PUSH_UNAVAILABLE/);
  await alert();
  assert.equal(await count(),0);
  await assert.rejects(value(root,"footlink_private.start_push('not-a-project')"),/INVALID_PROJECT/);
  assert.equal(await start(),true);
  const abandoned = await latest();
  assert.equal(await start(),true);
  assert.equal(await claim(abandoned),null);
  const init = await latest();
  assert.equal(await worker(service,"finish",init,appKeys),null);
  assert.deepEqual(await claim(init),{kind:"init"});
  assert.equal(await claim(init),null);
  assert.equal(await worker(service,"finish",init,{publicKey:"bad"}),null);
  assert.deepEqual(await worker(service,"finish",init,appKeys),{ok:true});
  assert.equal(await worker(service,"finish",init,appKeys),null);
  assert.equal(await start(),false);
  assert.equal(await value(root,"(select count(*)::int from vault.decrypted_secrets)"),1);
  assert.deepEqual(await settings(host.db,"key"),{publicKey:appKeys.publicKey});
  console.log("PASS push role boundaries, one-use initialization, retry and non-rotating key");

  await assert.rejects(settings(host.db,"unknown"),/INVALID_ACTION/);
  for (const [url,pub,secret] of [["https://example.invalid/fixture",key,auth],[endpoint(1),"bad",auth],[endpoint(1),key,"bad"]]) {
    await assert.rejects(value(host.db,"public.push_settings('subscribe',$1,$2,$3)",url,pub,secret),/INVALID_DEVICE/);
  }
  assert.deepEqual(await settings(host.db,"status"),off);
  assert.deepEqual(await settings(host.db,"subscribe"),on);
  assert.deepEqual(await settings(host.db,"subscribe"),on);
  assert.deepEqual(await settings(host.db,"status"),on);
  for (const db of [sibling,player.db]) {
    for (const action of ["status","test","unsubscribe"]) assert.deepEqual(await settings(db,action),off);
    await assert.rejects(settings(db,"subscribe"),/DEVICE_CONFLICT/);
  }
  assert.equal(await count(),2);
  assert.deepEqual(await settings(host.db,"status"),on);
  for (const n of [2,3]) assert.deepEqual(await settings(host.db,"subscribe",n),on);
  await assert.rejects(settings(host.db,"subscribe",4),/DEVICE_LIMIT/);
  assert.deepEqual(await settings(host.db,"unsubscribe",3),off);
  const initialCount = await count();
  assert.deepEqual(await settings(host.db,"test",2),on);
  const test = await latest();
  const results = await Promise.all([claim(test),worker(otherWorker,"claim",test)]);
  assert.deepEqual(results.filter(Boolean),[{kind:"test",...appKeys,
    subscription:{endpoint:endpoint(2),expirationTime:null,keys:{p256dh:key,auth}}}]);
  assert.deepEqual(await finish(test,"accepted"),{ok:true});
  assert.equal(await finish(test,"accepted"),null);
  await settings(host.db,"test",2);
  const gone = await latest();
  assert.equal((await claim(gone)).kind,"test");
  assert.deepEqual(await finish(gone,"gone"),{ok:true});
  assert.deepEqual(await settings(host.db,"status",2),off);
  assert.deepEqual(await settings(host.db,"status"),on);
  await settings(host.db,"test");
  const expired = await latest();
  await root.query("update footlink_private.push_jobs set issued=now()-interval '121 seconds' where token=$1",[expired]);
  assert.equal(await claim(expired),null);
  await assert.rejects(settings(host.db,"test"),/RATE_LIMIT_HOUR/);
  assert.equal(await count(),initialCount+3);
  assert.deepEqual((await root.query("select accepted::int,failed::int from footlink_private.push_config")).rows,[{accepted:1,failed:1}]);
  console.log("PASS session-bound device ownership, three-device limit, single winning claim, gone response, expiry and three tests per hour");

  const before = await count();
  await alert("receipt");
  await alert("cancel_received");
  await alert("confirmed","obsolete");
  assert.equal(await count(),before);
  const game = await value(host.db,"public.beta_publish($1)",listing);
  const request = await value(player.db,"public.apply_to_match($1,1)",game);
  assert.equal(await count(),before+1);
  const application = await latest();
  assert.deepEqual(await claim(application),{kind:"alert",...appKeys,
    subscription:{endpoint:endpoint(1),expirationTime:null,keys:{p256dh:key,auth}}});
  assert.deepEqual(await finish(application,"accepted"),{ok:true});
  const notices = await value(host.db,"public.beta_alerts()");
  assert.ok(notices.some(n=>n.kind==="apply" && n.state==="manual"));
  await value(host.db,"public.confirm_match_request($1)",request);
  assert.equal(await count(),before+1);
  const ack = await alert();
  const acknowledged = await latest();
  assert.equal(await value(host.db,"public.beta_ack_alert($1)",ack),true);
  assert.equal(await claim(acknowledged),null);
  const superseded = await alert();
  const obsolete = await latest();
  await root.query("update footlink_private.alerts set state='obsolete' where id=$1",[superseded]);
  assert.equal(await claim(obsolete),null);
  const revoked = await pending();
  assert.deepEqual(await settings(host.db,"unsubscribe"),off);
  assert.equal(await claim(revoked),null);
  assert.deepEqual(await settings(host.db,"subscribe"),on);
  for (const [disable,enable,id] of [
    ["auth.sessions set not_after=now() where id","auth.sessions set not_after=null where id",sid],
    ["auth.users set banned_until=now()+interval '1 hour' where id","auth.users set banned_until=null where id",host.uid],
    ["footlink_private.members set suspended=true where user_id","footlink_private.members set suspended=false where user_id",host.uid],
  ]) {
    const token = await pending(), current = await count();
    await root.query("update "+disable+"=$1",[id]);
    await assert.rejects(settings(host.db,"status"),/LOGIN_REQUIRED/);
    assert.equal(await claim(token),null);
    await alert();
    assert.equal(await count(),current);
    await root.query("update "+enable+"=$1",[id]);
  }
  console.log("PASS match application triggers only the opted-in recipient, cancellation of acknowledged, obsolete, opted-out and blocked deliveries");

  const other = await open();
  const limit = await count();
  await root.query("update footlink_private.push_config set sent_day=999,sent_month=9999");
  const concurrent = await Promise.all([alert(),alert("confirmed","manual",other)]);
  assert.equal(await count(),limit+1);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.alerts where id=any($1))",concurrent),2);
  await root.query("update footlink_private.push_config set sent_day=0");
  await alert();
  assert.equal(await count(),limit+1);
  await root.query("update footlink_private.push_config set sent_month=1000,sent_day=1000");
  await alert();
  assert.equal(await count(),limit+1);
  await root.query("update footlink_private.push_config set budget_date=(date_trunc('month',budget_date::timestamp)-interval '1 day')::date,sent_month=10000");
  const logout = await pending();
  assert.deepEqual((await root.query("select sent_day,sent_month from footlink_private.push_config")).rows,[{sent_day:1,sent_month:1}]);
  await root.query("delete from auth.sessions where id=$1",[sid]);
  assert.equal(await claim(logout),null);
  assert.deepEqual(await settings(sibling,"status"),off);
  assert.deepEqual(await settings(sibling,"subscribe"),on);
  await root.query("drop function net.http_post(text,jsonb,jsonb,jsonb,integer)");
  const fallback = await alert();
  assert.ok((await value(sibling,"public.beta_alerts()")).some(n=>n.id===fallback));
  assert.equal(await value(root,"(select count(*)::int from footlink_private.push_jobs where event_id=$1)",fallback),0);

  for (const row of (await root.query("select url,body,params,headers,timeout_ms from net.requests")).rows) {
    assert.match(row.body.ticket,/^[a-f0-9-]{36}$/);
    assert.deepEqual(row,{url:"https://"+project+".supabase.co/functions/v1/footlink-push",
      body:{ticket:row.body.ticket},params:{},headers:{"Content-Type":"application/json"},timeout_ms:14000});
  }
  console.log("PASS atomic daily/monthly cap, rollover, logout, private-data-free webhook and in-app fallback during pg_net outage");
} finally {
  await Promise.all(clients.map(db=>db.end()));
}
