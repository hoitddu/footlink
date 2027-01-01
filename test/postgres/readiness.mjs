// Run via run-local.sh against a disposable, freshly migrated cluster only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

const cluster = process.env.FOOTLINK_TEST_CLUSTER;
assert.match(cluster || "", /^\/tmp\/footlink-pg\.[A-Za-z0-9]{8}\/data$/);
const db = new Client({ host: "127.0.0.1", port: 15475, database: "beta_lab", user: "postgres", ssl: false });
const sql = async (query, args) => (await db.query(query, args)).rows[0];
const value = async (query, ...args) => Object.values(await sql(query, args))[0];
const denied = (action, message) => assert.rejects(action, { code: "P0001", message });
const privileged = async () => {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claim.sub','',false)");
};
const as = async (id) => {
  await db.query("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
};
const op = randomUUID();
const stage = async (action, setting = null, evidence = null) => {
  await as(op);
  return value("select public.beta_control($1,$2,$3)", action, setting, evidence);
};
const checked = code => stage("check", code, "격리 환경 검증");
const snapshot = async () => {
  await as(op);
  return value("select public.beta_dashboard()");
};
const verifyUser = async (user) => {
  await privileged();
  await db.query("insert into auth.users values($1,$2,now(),false)", [user, user + "@example.invalid"]);
  await as(user);
};
const current = () => value("select public.beta_status()");
const enroll = async (user, code, version = "2027-01-01.v2") => {
  await as(user);
  return value("select public.beta_enroll($1,true,$2,true,true)", code, version);
};
const profile = (user, nickname) => value(`insert into public.profiles(auth_user_id,nickname,age,skill_level)
  values($1,$2,25,'mid') returning id`,user,nickname);
const participant = async (code) => {
  const id = randomUUID();
  await verifyUser(id);
  assert.equal(await enroll(id,code),true);
  return id;
};
const game = async title => value("select public.beta_publish($1::jsonb)", {
  title, address:"경기 수원시 영통구", lat:37.25, lng:127.03, start_at:new Date(Date.now()+86400000).toISOString(),
  fee:10000, total_slots:3, duration_minutes:90, sport_type:"futsal", futsal_format:"5vs5",
  skill_level:"mid", position_targets:[], contact_type:"phone", contact_link:"01000000001",
  setting:"indoor", settlement:"onsite", note:"", venue_confirmed:true,
  venue_rules:"실내화", cancel_policy:"우천 취소",
});
const review = async (id, verified) => {
  await as(op);
  return value("select public.review_venue($1,1,$2)",id,verified);
};
try {
  await db.connect();
  assert.equal(await value("show data_directory"),cluster);
  assert.equal(await value("select count(*)::int from footlink_private.members"),0);
  await db.query("insert into footlink_private.operators(user_id) values ($1)",[op]);

  await denied(stage("mode", "pilot", "비인증 계정 차단"),"OPERATOR_REQUIRED");
  await verifyUser(op);
  await stage("mode", "pilot", "책임자 승인");
  for (let i=1;i<=15;i++) await checked("P"+String(i).padStart(2,"0"));
  await checked("M01");
  await denied(checked("G01"),"STAGE_INCOMPLETE");
  assert.equal((await snapshot()).verified_operators,1);
  await denied(stage("start","5"),"BACKUP_REQUIRED");
  const backup = randomUUID();
  await privileged();
  await db.query("insert into footlink_private.operators(user_id) values($1)",[backup]);
  await verifyUser(backup);
  await privileged();
  await db.query("update auth.users set is_anonymous=true where id=$1",[backup]);
  assert.equal((await snapshot()).verified_operators,1);
  await denied(stage("start","5"),"BACKUP_REQUIRED");
  await privileged();
  await db.query("update auth.users set is_anonymous=false where id=$1",[backup]);
  assert.equal((await snapshot()).verified_operators,2);
  await stage("start","5");
  await denied(stage("mode","listed","전환"),"PAUSE_REQUIRED");
  const token = await stage("invite");
  await denied(stage("invite"),"PILOT_MATCH_REQUIRED");
  assert.equal(await enroll(op,token),false);
  assert.equal(await enroll(backup,token),false);
  for (const reason of ["banned_until=now()+interval '1 hour'","deleted_at=now()","email_confirmed_at=null","is_anonymous=true"]) {
    await privileged();
    await db.query("update auth.users set "+reason+" where id=$1",[backup]);
    await as(backup);
    assert.equal((await current()).operator,false);
    await denied(value("select public.beta_dashboard()"),"OPERATOR_REQUIRED");
    assert.equal((await snapshot()).verified_operators,1);
    assert.equal(await value("select public.beta_invites_open()"),false);
    await privileged();
    await db.query("update auth.users set banned_until=null,deleted_at=null,email_confirmed_at=now(),is_anonymous=false where id=$1",[backup]);
  }
  await privileged();
  assert.equal(await value("select count(*)::int from footlink_private.invites where consumed_by is not null"),0);
  assert.equal(await value("select count(*)::int from footlink_private.members"),0);
  console.log("PASS operators cannot spend a host code, unusable staff lose access and pause invites");
  const owner = randomUUID();
  assert.equal(await enroll(owner,token,"2027-01-01"),false);
  await privileged();
  await db.query("update auth.users set email_confirmed_at=null where id=$1",[backup]);
  assert.equal(await value("select public.beta_invites_open()"),false);
  assert.equal(await enroll(owner,token),false);
  await denied(stage("invite"),"BACKUP_REQUIRED");
  await privileged();
  await db.query("update auth.users set email_confirmed_at=now() where id=$1",[backup]);
  await as(owner);
  for (const scope of ["public","footlink_private"]) {
    assert.equal(await value("select to_regprocedure($1)",scope+".beta_enroll(text,boolean,text)"),null);
    for (const flags of ["true,false","null,true","false,true","true,null"]) {
      assert.equal(await value(`select ${scope}.beta_enroll($1,true,'2027-01-01.v2',${flags})`,token),false);
    }
  }
  await privileged();
  assert.equal(await value("select count(*)::int from footlink_private.consent_receipts"),0);
  assert.equal(await enroll(owner,token),true);
  await privileged();
  assert.equal(await value("select count(*)::int from footlink_private.consent_receipts where user_id=$1 and flow='enroll' and collection and sharing and adult",owner),1);
  await as(owner);
  console.log("PASS live staffing gate at opening, issue and use, separate consent flags and atomic receipt");
  assert.equal((await current()).recovery,true);
  await denied(profile(owner,"가상총무"),"INVITE_REQUIRED");
  await verifyUser(owner);
  assert.equal((await current()).enrolled,true);
  await profile(owner,"가상총무");
  const first = await game("첫 경기");
  const next = await game("다음 경기");
  await denied(stage("invite",first),"PILOT_MATCH_REQUIRED");
  await review(first,true);
  await review(next,true);
  const playerCode = await stage("invite",first);
  assert.equal(await enroll(op,playerCode),false);
  await review(first,false);
  const player = randomUUID();
  await verifyUser(player);
  assert.equal(await enroll(player,playerCode),false);
  assert.equal((await snapshot()).games.length,1);
  const otherCode = await stage("invite",next);
  await participant(otherCode);
  await review(first,true);
  assert.equal(await enroll(player,playerCode),true);
  assert.equal(await enroll(randomUUID(),playerCode),false);
  await as(player);
  await profile(player,"가상선수");
  console.log("PASS host bootstrap, verified-game invitations, recheck on use and independent match availability");

  // Previously active users keep their account ID, but need fresh consent and a recoverable sign-in.
  await privileged();
  await db.query("update footlink_private.members set consent_version='2027-01-01' where user_id=$1",[player]);
  await as(player);
  assert.equal((await current()).renew,true);
  await denied(value("select public.apply_to_match($1,1)",first),"RECOVERY_REQUIRED");
  assert.equal(await value("select public.beta_renew(true,'2027-01-01',true,true)"),false);
  assert.equal(await value("select public.beta_renew(true,'2027-01-01.v2',true,false)"),false);
  assert.equal(await value("select public.beta_renew(true,'2027-01-01.v2',true,true)"),true);
  assert.equal(await value("select public.beta_renew(true,'2027-01-01.v2',true,true)"),false);
  await privileged();
  assert.equal(await value("select count(*)::int from footlink_private.consent_receipts where user_id=$1 and flow='renew'",player),1);
  await privileged();
  await db.query("update auth.users set email_confirmed_at=null where id=$1",[player]);
  await as(player);
  await denied(value("select public.apply_to_match($1,1)",first),"RECOVERY_REQUIRED");
  await denied(game("복구 전"),"RECOVERY_REQUIRED");
  await privileged();
  await db.query("update auth.users set email_confirmed_at=now() where id=$1",[player]);
  await as(player);
  await value("select public.apply_to_match($1,1)",first);
  console.log("PASS consent upgrade and verified account required for first profile, listing, application");

  for (let i=0;i<2;i++) await participant(await stage("invite",first));
  const roster = (await snapshot()).roster;
  assert.equal(roster.length,5);
  assert.equal(JSON.stringify(roster).includes(player),false);
  await denied(stage("retire",roster.find(item => item.nickname==="가상선수").id,"인계"),"OPEN_OBLIGATIONS");
  await denied(stage("retire",roster.find(item => item.nickname==="가상총무").id,"인계"),"OPEN_OBLIGATIONS");
  const unused = roster.find(item => !item.nickname).id;
  await stage("retire",unused,"이탈 승인");
  await denied(stage("retire",unused,"다시"),"MEMBER_UNAVAILABLE");
  const replacement = await stage("invite",first);
  await denied(stage("invite",first),"CAPACITY");
  const leaver = await participant(replacement);
  assert.equal((await snapshot()).stats.invited,5);
  await checked("S01"); await checked("S02"); await checked("G01");
  await denied(checked("G02"),"STAGE_INCOMPLETE");
  await denied(stage("start","30"),"STAGE_INCOMPLETE");
  await stage("start","10");
  await denied(checked("G02"),"STAGE_INCOMPLETE");
  for (let i=0;i<5;i++) await participant(await stage("invite",first));
  await checked("G02");
  await stage("start","30");
  assert.equal((await snapshot()).control.seats,30);
  await stage("pause");
  await stage("mode","listed","책임자 승인");
  await checked("S01"); await checked("S02"); await checked("G01");
  await denied(stage("start","10"),"SUPPLY_INCOMPLETE");
  console.log("PASS active obligations, exactly one replacement, 5 → 10 → 30 and separate listed gate");

  await as(leaver);
  await value("select public.beta_event('visit',null,null)");
  const ticket = await value("select public.beta_case('deletion',null,null,'삭제 요청')");
  const moderate = async action => {
    await as(op);
    return value("select public.beta_moderate($1,$2,'처리 결과')",ticket,action);
  };
  await moderate("review");
  await denied(moderate("resolve"),"ERASURE_UNVERIFIED");
  const verify = () => db.query("select footlink_private.verify_erasure($1,'검증 결과')",[ticket]);
  await assert.rejects(verify(),{code:"42501"});
  await privileged();
  await denied(verify(),"ERASURE_INCOMPLETE");
  // Only the fabricated account below is purged, never invoke this suite on a real project.
  await db.query("delete from footlink_private.invites where consumed_by=$1",[leaver]);
  const metric = await value("select metric_id from footlink_private.members where user_id=$1",leaver);
  await db.query("insert into footlink_private.alert_preferences values($1,true,now())",[leaver]);
  await db.query("insert into footlink_private.alerts(recipient,kind) values($1,'receipt')",[leaver]);
  await db.query("delete from footlink_private.members where user_id=$1",[leaver]);
  assert.equal(await value("select count(*)::int from footlink_private.consent_receipts where user_id=$1",leaver),0);
  await db.query("delete from auth.users where id=$1",[leaver]);
  assert.equal(await value("select count(*)::int from footlink_private.alert_preferences where user_id=$1",leaver),0);
  await denied(verify(),"ERASURE_INCOMPLETE");
  await db.query("delete from footlink_private.alerts where recipient=$1",[leaver]);
  await denied(verify(),"ERASURE_INCOMPLETE");
  assert.equal((await db.query("delete from footlink_private.events where member_id=$1",[metric])).rowCount,1);
  await verify();
  assert.equal((await snapshot()).erased.includes(ticket),true);
  await moderate("resolve");
  console.log("PASS deletion receipt differs from verified erasure and moderator cannot self-certify");
} finally {
  await db.end();
}
