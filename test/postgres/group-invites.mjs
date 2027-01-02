// Synthetic sessions in an isolated loopback cluster. No live login or invitation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, clients } = fixtures;
const value = async (db, expression, ...args) =>
  (await db.query("select " + expression + " as result", args)).rows[0].result;
const control = (db, action, limit = null, days = null, match = null, id = null) =>
  value(db, "public.group_invite_control($1,$2,$3,$4,$5)", action, limit, days, match, id);
const info = (db, token) => value(db, "public.group_invite_info($1)", token);
const consent = [true, "2027-01-01.v2", true, true];
const join = (db, token, flags = consent, profile = ["  가상총무  ",30,"mid"]) =>
  value(db, "public.group_signup($1,$2,$3,$4,$5,$6,$7,$8)", token, ...flags, ...profile);
const claims = (db, sid) => value(db, "set_config('request.jwt.claims',$1,false)", JSON.stringify({session_id:sid}));
async function account(root, provider = "kakao") {
  const db = await open(), id = randomUUID(), sid = randomUUID();
  await root.query("insert into auth.users values($1,$2,now(),false)", [id,id+"@example.invalid"]);
  await root.query("insert into auth.sessions values($1,$2,null)", [sid,id]);
  await root.query("insert into auth.identities values($1,$2)", [id,provider]);
  await db.query("set role authenticated");
  await value(db, "set_config('request.jwt.claim.sub',$1,false)", id);
  await claims(db,sid);
  return { db, id, sid };
}
try {
  const root = await open(), guest = await open(), service = await open();
  await guest.query("set role anon");
  await service.query("set role service_role");
  const op = await account(root), spare = await account(root), email = await account(root,"email");
  const google = await account(root,"google"), kakao = await account(root);
  await root.query("insert into footlink_private.operators values($1),($2)",[op.id,spare.id]);
  const stage = (action, input = null, proof = null) =>
    value(op.db,"public.beta_control($1,$2,$3)",action,input,proof);
  const reserve = () => value(op.db,"(public.beta_dashboard()->'stats'->>'reserved')::int");
  const create = (n, days = 3, game = null) => control(op.db,"create",n,days,game);
  const revoke = id => control(op.db,"revoke",null,null,null,id);
  for (const db of [guest,service,kakao.db,op.db]) {
    await assert.rejects(db.query("select * from footlink_private.group_links"),{code:"42501"});
    await assert.rejects(db.query("select footlink_private.group_session_ok()"),{code:"42501"});
    await assert.rejects(db.query("select footlink_private.group_invite_join(null,true,null,true,true)"),{code:"42501"});
  }
  assert.equal(await value(root,"to_regprocedure('public.group_invite_join(text,boolean,text,boolean,boolean)')"),null);
  for (const db of [guest, service]) {
    await assert.rejects(control(db,"list"),{code:"42501"});
    await assert.rejects(join(db,"0".repeat(64)),{code:"42501"});
  }
  await assert.rejects(control(kakao.db,"list"),/OPERATOR_REQUIRED/);
  await claims(op.db,spare.sid);
  await assert.rejects(control(op.db,"list"),/OPERATOR_REQUIRED/);
  await claims(op.db,op.sid);
  await assert.rejects(create(1),/GATE_INCOMPLETE/);
  for (const [limit,days] of [[null,1],[0,1],[101,1],[1,0],[1,null],[1,8]]) {
    await assert.rejects(create(limit,days),/INVALID_ACTION/);
  }
  for (const token of [null,"","a","F".repeat(64),"0".repeat(64)]) {
    assert.deepEqual(await info(guest,token),{status:"invalid"});
  }
  for (let i=1;i<=15;i++) await stage("check","P"+String(i).padStart(2,"0"),"격리 검증");
  await stage("check","M01","격리 검증");
  await stage("start","5");
  await assert.rejects(create(100),/CAPACITY/);
  await assert.rejects(create(1,3,randomUUID()),/PILOT_MATCH_REQUIRED/);
  const first = await create(3);
  assert.match(first.token,/^[0-9a-f]{64}$/);
  const [link] = first.links;
  assert.deepEqual(link, { id:link.id, matchId:null, createdAt:link.createdAt, expiresAt:link.expiresAt,
    revoked:false, capacity:3, joined:0, remaining:3 });
  assert.equal(Date.parse(link.expiresAt)-Date.parse(link.createdAt)>2.99*86400000,true);
  assert.deepEqual(await control(spare.db,"list"),{links:first.links});
  assert.equal(await value(root,"exists(select from footlink_private.group_links where token_hash=sha256(convert_to($1,'UTF8')))",first.token),true);
  assert.equal(await value(root,"exists(select from footlink_private.audit where action like '%'||$1||'%')",first.token),false);
  for (let i=0;i<4;i++) {
    assert.deepEqual(await info(guest,first.token),{status:"open",matchId:null,expiresAt:link.expiresAt});
  }
  assert.equal(await reserve(),3);
  const individual = await stage("invite");
  await assert.rejects(create(2),/CAPACITY/);
  const other = await create(1);
  await assert.rejects(stage("invite"),/CAPACITY/);
  assert.equal(await reserve(),5);
  console.log("PASS private link secrets, read-only preview, operator session, physical seats shared with legacy codes");

  for (const flags of [[null,...consent.slice(1)],[true,"old",true,true],[true,consent[1],false,true],[...consent.slice(0,3),null]]) {
    assert.equal((await join(kakao.db,first.token,flags)).status,"consent");
  }
  assert.equal((await join(op.db,first.token)).status,"forbidden");
  assert.equal((await join(email.db,first.token)).status,"identity");
  for (const sid of [null,randomUUID(),spare.sid]) {
    await claims(kakao.db,sid);
    assert.equal((await join(kakao.db,first.token)).status,"identity");
  }
  await claims(kakao.db,kakao.sid);
  await root.query("update auth.sessions set not_after=now() where id=$1",[kakao.sid]);
  assert.equal((await join(kakao.db,first.token)).status,"identity");
  await root.query("update auth.sessions set not_after=null where id=$1",[kakao.sid]);
  for (const bad of ["email_confirmed_at=null","is_anonymous=true","deleted_at=now()","banned_until=now()+interval '1 hour'"]) {
    await root.query("update auth.users set "+bad+" where id=$1",[kakao.id]);
    assert.equal((await join(kakao.db,first.token)).status,"identity");
    await root.query("update auth.users set email_confirmed_at=now(),is_anonymous=false,deleted_at=null,banned_until=null where id=$1",[kakao.id]);
  }
  await root.query("update auth.users set is_anonymous=true where id=$1",[spare.id]);
  assert.equal((await info(guest,first.token)).status,"closed");
  assert.equal((await join(kakao.db,first.token)).status,"closed");
  await root.query("update auth.users set is_anonymous=false where id=$1",[spare.id]);
  assert.equal(await reserve(),5);
  for (const profile of [[null,19,"high"],["가".repeat(31),20,"low"],["　",30,"mid"],
    ["01000000001",40,"beginner"],["https://example.invalid",50,"high"],
    ["선수",23,"mid"],["선수",null,"mid"],["선수",30,"admin"],["선수",30,null]]) {
    await assert.rejects(join(kakao.db,first.token,consent,profile),/INVALID_PROFILE/);
  }
  assert.equal(await reserve(),5);
  assert.equal(await value(root,"exists(select from footlink_private.members where user_id=$1)",kakao.id),false);
  assert.equal(await value(root,"exists(select from footlink_private.consent_receipts where user_id=$1)",kakao.id),false);
  assert.equal(await value(root,"exists(select from public.profiles where auth_user_id=$1)",kakao.id),false);
  assert.equal((await control(op.db,"list")).links.find(l=>l.id===link.id).joined,0);
  assert.deepEqual(await join(kakao.db,first.token),{status:"joined",matchId:null});
  assert.equal((await join(kakao.db,first.token,consent,["바뀐이름",50,"high"])).status,"member");
  assert.deepEqual((await kakao.db.query("select nickname,age,skill_level,preferred_regions,preferred_mode from public.profiles")).rows,
    [{nickname:"가상총무",age:30,skill_level:"mid",preferred_regions:["수원"],preferred_mode:"solo"}]);
  assert.equal((await join(kakao.db,other.token)).status,"member");
  // A returning user can have a legacy settings row without a current membership.
  await root.query("insert into footlink_private.members(user_id,consent_version) values($1,'2027-01-01.v2')",[google.id]);
  await google.db.query("insert into public.profiles(auth_user_id,nickname,age,skill_level) values($1,'기존선수',25,'low')",[google.id]);
  await root.query("delete from footlink_private.members where user_id=$1",[google.id]);
  assert.equal((await join(google.db,first.token)).status,"joined");
  assert.deepEqual((await google.db.query("select nickname,age,skill_level from public.profiles")).rows,
    [{nickname:"기존선수",age:25,skill_level:"low"}]);
  console.log("PASS profile trigger rolls back seats, membership and consent together, retries preserve existing profiles");
  assert.equal(await reserve(),3);
  const players = await Promise.all(Array.from({length:7},() => account(root)));
  const race = await Promise.all(players.map(player=>join(player.db,first.token)));
  assert.equal(race.filter(r=>r.status==="joined").length,1);
  assert.equal(race.filter(r=>r.status==="full").length,6);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.consent_receipts where adult and collection and sharing)"),3);
  assert.deepEqual(await info(guest,first.token),{status:"full"});
  assert.equal((await join(kakao.db,first.token)).status,"member");
  assert.equal((await control(op.db,"list")).links.find(l=>l.id===link.id).joined,3);
  assert.equal(await reserve(),2);
  console.log("PASS account and consent checks, stale sessions, two providers, idempotency, 1 of 7 claims for last seat");

  await revoke(other.links[0].id);
  await revoke(other.links[0].id);
  assert.equal((await info(guest,other.token)).status,"revoked");
  assert.equal(await reserve(),1);
  assert.equal(await value(email.db,"public.beta_enroll($1,true,$2,true,true)",individual,consent[1]),true);
  const stale = await create(1);
  await root.query("update footlink_private.group_links set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=$1",[stale.links[0].id]);
  await root.query("update footlink_private.invites set expires_at=now()-interval '1 day' where group_id=$1",[stale.links[0].id]);
  assert.equal((await info(guest,stale.token)).status,"expired");
  const remaining = players[race.findIndex(r=>r.status==="full")];
  assert.equal((await join(remaining.db,stale.token)).status,"expired");
  const unused = await create(1);
  await stage("pause");
  assert.equal(await reserve(),0);
  assert.equal((await value(kakao.db,"public.beta_status()")).enrolled,true);
  await stage("start","5");
  assert.equal((await info(guest,unused.token)).status,"revoked");
  assert.equal((await join(remaining.db,unused.token)).status,"revoked");
  assert.equal((await control(op.db,"list")).links.find(l=>l.id===unused.links[0].id).revoked,true);
  console.log("PASS revoke and expiry release capacity, pause preserves members, restart cannot resurrect a link");

  await stage("pause");
  await stage("mode","pilot","격리 검증");
  await stage("start","5");
  await assert.rejects(create(1),/PILOT_MATCH_REQUIRED/);
  const game = await value(kakao.db,"public.beta_publish($1::jsonb)",{...fixtures.listing,terms_version:1});
  await assert.rejects(create(1,1,game),/PILOT_MATCH_REQUIRED/);
  await value(op.db,"public.review_venue($1,1,true)",game);
  const target = await create(1,1,game);
  assert.equal((await info(guest,target.token)).matchId,game);
  await value(op.db,"public.review_venue($1,1,false)",game);
  assert.equal((await join(remaining.db,target.token)).status,"closed");
  await value(op.db,"public.review_venue($1,1,true)",game);
  assert.deepEqual(await join(remaining.db,target.token),{status:"joined",matchId:game});
  assert.deepEqual(await info(guest,target.token),{status:"full",matchId:game});
  await value(op.db,"public.review_venue($1,1,false)",game);
  assert.deepEqual(await info(guest,target.token),{status:"full"});
  assert.equal(await value(root,"(select count(*)::int from public.match_requests where match_id=$1)",game),0);
  console.log("PASS reviewed game only, recheck after withdrawal, membership never auto-applies to a match");
} finally {
  await Promise.all(clients.map(c=>c.end()));
}
