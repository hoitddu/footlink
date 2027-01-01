// Disposable PostgreSQL only. No map clients, queries, API keys or HTTP.
import assert from "node:assert/strict";
import fixtures from "./fixtures.cjs";

const {open,member,clients}=fixtures;
const scalar=async(db,sql,...args)=>(await db.query("select "+sql+" as value",args)).rows[0].value;
const seed=(db,...args)=>scalar(db,"footlink_private.seed_venue_budget($1,$2,$3)",...args);
const reserve=(db,kind)=>scalar(db,"public.beta_reserve_venue($1)",kind);
const summary=db=>scalar(db,"public.beta_venue_budget()");
const today="(clock_timestamp() at time zone 'Asia/Seoul')::date";
try {
  const root=await open(), guest=await open(), service=await open(), stranger=await open();
  await guest.query("set role anon");
  await service.query("set role service_role");
  await stranger.query("set role authenticated");
  await stranger.query("select set_config('request.jwt.claim.sub',gen_random_uuid()::text,false)");
  const ops=await member(root,"예산운영");
  await root.query("insert into footlink_private.operators values($1)",[ops.uid]);
  const accounts=await Promise.all(Array.from({length:8},(_,i)=>member(root,"지도"+i)));
  const {db,uid}=accounts[0];
  for(const conn of [guest,service,db,ops.db]) {
    await assert.rejects(seed(conn,"search",100,1000),{code:"42501"});
    await assert.rejects(conn.query("select * from footlink_private.venue_budget"),{code:"42501"});
    await assert.rejects(conn.query("update footlink_private.venue_budget set day_used=0"),{code:"42501"});
  }
  for(const conn of [guest,service]) {
    await assert.rejects(reserve(conn,"search"),{code:"42501"});
    await assert.rejects(summary(conn),{code:"42501"});
  }
  await assert.rejects(summary(db),/OPERATOR_REQUIRED/);
  assert.equal(await reserve(stranger,"search"),"forbidden");
  for(const kind of [null,"","SEARCH","unknown","address "]) assert.equal(await reserve(db,kind),"forbidden");
  await assert.rejects(db.query("select public.beta_reserve_venue('search',0)"),{code:"42883"});
  const empty={ready:false,day:0,month:0};
  assert.deepEqual(await summary(ops.db),{search:empty,address:empty});
  for(const args of [["other",1,1],["search",-1,0],["address",101,1000],["search",0,1001],["search",1,null]]) {
    await assert.rejects(seed(root,...args),/INVALID_BUDGET/);
  }
  assert.equal(await reserve(db,"search"),"limit");
  await root.query("begin");
  await seed(root,"search",0,0);
  await root.query("set local role authenticated");
  await root.query("select set_config('request.jwt.claim.sub',$1,true)",[uid]);
  assert.equal(await reserve(root,"search"),"limit");
  await root.query("rollback");
  await seed(root,"search",1,10);
  const review = day => root.query("update footlink_private.venue_budget set free_until="+today+day+" where kind='search'");
  assert.equal(await reserve(db,"search"),"limit");
  assert.equal((await summary(ops.db)).search.ready,false);
  await review("");
  assert.equal(await reserve(db,"search"),"limit");
  await review("-1");
  assert.equal(await reserve(db,"search"),"limit");
  await assert.rejects(db.query("update footlink_private.venue_budget set free_until=current_date+1"),{code:"42501"});
  await review("+2");
  console.log("PASS temporary free search fails closed on missing, current and expired KST deadlines");
  assert.equal(await reserve(db,"address"),"limit");
  await assert.rejects(seed(root,"search",100,1000),{code:"23505"});
  await seed(root,"address",80,1);
  await root.query("update footlink_private.members set suspended=true where user_id=$1",[uid]);
  assert.equal(await reserve(db,"search"),"forbidden");
  await root.query("update footlink_private.members set suspended=false,consent_version='2027-01-01' where user_id=$1",[uid]);
  assert.equal(await reserve(db,"search"),"forbidden");
  await root.query("update footlink_private.members set consent_version='2027-01-01.v2' where user_id=$1",[uid]);
  await root.query("update auth.users set email_confirmed_at=null where id=$1",[uid]);
  assert.equal(await reserve(db,"search"),"forbidden");
  await root.query("update auth.users set email_confirmed_at=now() where id=$1",[uid]);
  assert.deepEqual(await summary(ops.db),{search:{ready:true,day:99,month:990},address:{ready:true,day:20,month:999}});
  console.log("PASS venue RPC permissions, locked until single verified seed, enforced enrollment and operator-only counters");

  // Each caller has its own connection. A downstream failure cannot refund
  // the already committed reservation. Retrying needs a fresh allowance.
  for(const kind of ["search","address"]) {
    const results=await Promise.all(accounts.map(a=>reserve(a.db,kind)));
    assert.equal(results.filter(r=>r==="ok").length,1);
    assert.equal(results.filter(r=>r==="limit").length,7);
    assert.equal(await reserve(db,kind),"limit");
  }
  const full={search:{ready:true,day:100,month:991},address:{ready:true,day:21,month:1000}};
  assert.deepEqual(await summary(ops.db),full);
  console.log("PASS independent last daily search and monthly address slot: 1 of 8 reservations each, retry blocked");

  // Move only synthetic counters. KST midnight is independent of the session zone.
  await db.query("set time zone 'Pacific/Honolulu'");
  await ops.db.query("set time zone 'Pacific/Kiritimati'");
  await root.query("update footlink_private.venue_budget set kst_day="+today+"-1 where kind='search'");
  const first=await scalar(root,"extract(day from "+today+")=1");
  assert.deepEqual((await summary(ops.db)).search,{ready:true,day:0,month:first?0:991});
  assert.equal(await reserve(db,"search"),"ok");
  assert.deepEqual((await summary(ops.db)).search,{ready:true,day:1,month:first?1:992});
  await root.query("update footlink_private.venue_budget set kst_day="+today+"-32 where kind='address'");
  assert.deepEqual((await summary(ops.db)).address,{ready:true,day:0,month:0});
  for(let i=0;i<100;i++) assert.equal(await reserve(db,"address"),"ok");
  assert.equal(await reserve(db,"address"),"limit");
  assert.deepEqual((await summary(ops.db)).address,{ready:true,day:100,month:100});
  console.log("PASS KST calendar rollover, 100 successful reservations after reset, 101st blocked");
} finally {
  await Promise.all(clients.map(c=>c.end()));
}
