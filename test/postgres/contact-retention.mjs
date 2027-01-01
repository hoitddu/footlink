// Isolated PostgreSQL fixture only. Never print contact values or profile data.
import assert from "node:assert/strict";
import fixtures from "./fixtures.cjs";

const {open,member,clients,listing}=fixtures;
const scalar=async(db,sql,...args)=>(await db.query("select "+sql+" as value",args)).rows[0].value;
const preview=(db,days=90,limit=2,except=[])=>scalar(db,
  "footlink_private.preview_contact_retention($1,$2,$3)",days,limit,except);
const apply=(db,approval="APPROVE CONTACT REDACTION",copies=1)=>scalar(db,
  "footlink_private.apply_contact_retention(90,2,2,$1,$2)",copies,approval);
const stats=db=>scalar(db,"public.beta_contact_retention()");
try {
  const root=await open(), other=await open(), guest=await open(), service=await open();
  const ops=await member(root,"점검운영"), player=await member(root,"참여자");
  const hosts=await Promise.all([member(root,"총무갑"),member(root,"총무을")]);
  await root.query("insert into footlink_private.operators values($1)",[ops.uid]);
  await guest.query("set role anon");
  await service.query("set role service_role");
  for(const db of [guest,service,ops.db,player.db]) {
    await assert.rejects(preview(db),{code:"42501"});
    await assert.rejects(apply(db),{code:"42501"});
    await assert.rejects(db.query("select * from footlink_private.contact_inventory"),{code:"42501"});
  }
  await assert.rejects(stats(guest),{code:"42501"});
  await assert.rejects(stats(player.db),/OPERATOR_REQUIRED/);
  await assert.rejects(apply(root),/PREVIEW_AND_APPROVAL_REQUIRED/);
  await root.query("begin isolation level repeatable read");
  await assert.rejects(preview(root),/DIRECT_DB_SESSION_REQUIRED/);
  await root.query("rollback");
  for(const args of [[89,1],[null,1],[90,51],[90,0],[90,1,[null]],[90,2,null]]) {
    await assert.rejects(preview(root,...args),/INVALID_RETENTION_SCOPE/);
  }
  const games=[],requests=[];
  for(let i=0;i<12;i++) {
    const host=hosts[i%2].db;
    const game=await scalar(host,"public.beta_publish($1)",{...listing,total_slots:1,
      start_at:new Date(Date.now()+(i+1)*3600000).toISOString()});
    const id=await scalar(player.db,"public.apply_to_match($1,1)",game);
    await scalar(host,"public.confirm_match_request($1)",id);
    games.push(game);
    requests.push(id);
  }
  await scalar(player.db,"public.request_match_cancellation($1)",requests[8]);
  await root.query("update footlink_private.attendance set outcome='attended'");
  for(let i=0;i<12;i++) {
    await root.query("update public.matches set status=$2,start_at=now()-$3::interval where id=$1",
      [games[i],i>=10?"matched":"closed",i===9?"90 days":i===10?"30 minutes":(150-i)+" days"]);
  }
  await root.query("update public.match_requests set accepted_contact_link=null where id=$1",[requests[1]]);
  await root.query("update public.matches set contact_link=null where id=$1",[games[2]]);
  await root.query("insert into footlink_private.holds(match_id) values($1)",[games[3]]);
  const dispute=(db,game)=>db.query("insert into footlink_private.cases(reporter,kind,match_id,note) values($1,'absence',$2,'재검토')",[player.uid,game]);
  await dispute(root,games[4]);
  await root.query("update footlink_private.attendance set disputed=true where request_id=$1",[requests[5]]);
  await root.query("update footlink_private.attendance set outcome='cancelled',refunded=false where request_id=$1",[requests[6]]);
  await root.query("update public.matches set settlement='advance' where id=$1",[games[7]]);
  await root.query("update footlink_private.attendance set outcome='no_show' where request_id=$1",[requests[7]]);
  const before={minimum_days:90,past_matches:11,past_copies:10,eligible_matches:3,eligible_copies:2,excluded_matches:8};
  assert.deepEqual(await stats(ops.db),before);
  assert.deepEqual(await preview(root,180),{days:180,matches:0,originals:0,copies:0});
  assert.deepEqual(await preview(root,90,1,[games[0]]),{days:90,matches:1,originals:1,copies:0});
  await assert.rejects(apply(root),/PREVIEW_AND_APPROVAL_REQUIRED/);
  console.log("PASS retention permissions, aggregate counts, safety floor, exclusions, transaction-bound preview");

  const start=async()=>{
    await root.query("begin");
    assert.deepEqual(await preview(root),{days:90,matches:2,originals:2,copies:1});
  };
  for(const args of [["NO"],[undefined,2]]) {
    await start();
    await assert.rejects(apply(root,...args),/REVIEW_RETENTION_BATCH|PREVIEW_AND_APPROVAL_REQUIRED/);
    await root.query("rollback");
  }
  await start();
  await assert.rejects(apply(other),/PREVIEW_AND_APPROVAL_REQUIRED/);
  await other.query("begin");
  await other.query("update footlink_private.attendance set disputed=true where request_id=$1",[requests[1]]);
  await assert.rejects(apply(root),{code:"55P03"});
  await other.query("rollback");
  await root.query("rollback");
  await start();
  await dispute(other,games[0]);
  await assert.rejects(apply(root),/RETENTION_BATCH_CHANGED/);
  await root.query("rollback");
  await other.query("update footlink_private.cases set status='resolved' where match_id=$1",[games[0]]);
  await start();
  await other.query("update public.match_requests set accepted_contact_link='fixture-change' where id=$1",[requests[0]]);
  await assert.rejects(apply(root),/RETENTION_BATCH_CHANGED/);
  await root.query("rollback");
  assert.deepEqual(await stats(ops.db),before);
  console.log("PASS approval, count mismatch, cross-session refusal, concurrent settlement, new dispute and changed contact");

  const preserved=()=>scalar(root,`jsonb_build_array(
    (select jsonb_agg(to_jsonb(m)-'contact_link'-'updated_at' order by id) from public.matches m),
    (select jsonb_agg(to_jsonb(r)-'accepted_contact_link'-'updated_at' order by id) from public.match_requests r),
    (select jsonb_agg(a order by a.request_id) from footlink_private.attendance a),
    (select jsonb_agg(u order by u.id) from auth.users u),
    (select jsonb_agg(p order by p.id) from public.profiles p),
    (select jsonb_agg(n order by n.id) from footlink_private.alerts n))`);
  const snapshot=await preserved();
  await start();
  assert.deepEqual(await apply(root),{matches:2,originals:2,copies:1});
  await root.query("rollback");
  assert.deepEqual(await stats(ops.db),before);
  await start();
  await apply(root);
  // A reporting transaction cannot attach an unseen case between the final
  // recheck and commit. The FK check must wait for the selected match lock.
  await other.query("begin");
  await other.query("set local lock_timeout='300ms'");
  await assert.rejects(dispute(other,games[1]),{code:"55P03"});
  await other.query("rollback");
  await root.query("commit");
  assert.ok(JSON.stringify(await preserved())===JSON.stringify(snapshot),"non-contact state changed");
  assert.deepEqual(await stats(ops.db),{...before,past_matches:9,past_copies:9,eligible_matches:1,eligible_copies:1});
  for(let i=0;i<games.length;i++) {
    assert.equal(await scalar(root,"(select contact_link is not null from public.matches where id=$1)",games[i]),i>=3);
    assert.equal(await scalar(root,"(select accepted_contact_link is not null from public.match_requests where id=$1)",requests[i]),i>=2);
  }
  await root.query("begin");
  assert.deepEqual(await preview(root),{days:90,matches:1,originals:0,copies:1});
  await scalar(root,"footlink_private.apply_contact_retention(90,1,0,1,'APPROVE CONTACT REDACTION')");
  await root.query("commit");
  assert.equal((await stats(ops.db)).eligible_matches,0);
  console.log("PASS rollback, exact selected batch only, copy-only cleanup, game/request/settlement/account preservation");
} finally {
  await Promise.all(clients.map(c=>c.end()));
}
