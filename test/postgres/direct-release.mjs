// Isolated, disposable database only. No real release, operator or invitation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, clients } = fixtures;
const value = async (db, expression, ...args) =>
  (await db.query("select " + expression + " as result", args)).rows[0].result;
async function account(root, connection) {
  const db = connection ?? await open(), id = randomUUID(), sid = randomUUID();
  await root.query("insert into auth.users values($1,$2,now(),false)", [id, id + "@example.invalid"]);
  await root.query("insert into auth.sessions values($1,$2,null)", [sid,id]);
  await root.query("insert into auth.identities values($1,'kakao')", [id]);
  await db.query("set role authenticated");
  await value(db, "set_config('request.jwt.claim.sub',$1,false)",id);
  await value(db, "set_config('request.jwt.claims',$1,false)", JSON.stringify({session_id:sid}));
  return {db, id, sid};
}

try {
  const root = await open();
  const op = await account(root), backup = await account(root), player = await account(root);
  const release = (db = op.db, proof = "격리 승인 기록") => value(db, "public.direct_open($1)", proof);
  const control = (action,setting = null,proof = null) => value(op.db,"public.beta_control($1,$2,$3)",action,setting,proof);
  const approve = code => control("check",code,"격리 검증 기록");
  const snapshot = () => value(op.db,"public.beta_dashboard()");
  const pulse = db => value(db,"public.launch_snapshot()");
  const ready = (db=op.db) => value(db,"public.launch_readiness()");
  const empty = { account:false, game:false, contact:false, safety:false };
  const complete = { account:true, game:true, contact:true, safety:true };
  const healthy = { permissions:true, capacity:true, metrics:true, staff:true, incidents:true };
  const save = (db=op.db, flags=complete) =>
    value(db,"public.save_launch_checks($1,$2,$3,$4)",flags.account,flags.game,flags.contact,flags.safety);
  const invite = n => value(op.db,"public.group_invite_control('create',$1,1,null,null)",n);
  const join = (code,db=player.db) => value(db,"public.group_signup($1,true,'2027-01-01.v2',true,true,'가상진입',30,'mid')",code);
  const enroll = (code,db=player.db) => value(db,"public.beta_enroll($1,true,'2027-01-01.v2',true,true)",code);

  for (const role of ["anon","service_role"]) {
    const db = await open();
    await db.query("set role "+role);
    await assert.rejects(release(db),{code:"42501"});
    await assert.rejects(pulse(db),{code:"42501"});
    await assert.rejects(ready(db),{code:"42501"});
    await assert.rejects(save(db),{code:"42501"});
    await assert.rejects(db.query("select * from footlink_private.launch_checks"),{code:"42501"});
    await assert.rejects(db.query("select * from footlink_private.launch_counts"),{code:"42501"});
    if (role === "anon") {
      assert.equal(await value(db,"public.launch_signal('unknown-url')"),false);
      assert.equal(await value(db,"public.launch_signal('lookup_error')"),true);
      await db.query("select public.launch_signal('link') from generate_series(1,140)");
    }
    await assert.rejects(value(db,"footlink_private.direct_open('격리 승인 기록')"),{code:"42501"});
  }
  await assert.rejects(release(player.db), /OPERATOR_REQUIRED/);
  await assert.rejects(pulse(player.db),/OPERATOR_REQUIRED/);
  await assert.rejects(ready(player.db),/OPERATOR_REQUIRED/);
  await assert.rejects(save(player.db),/OPERATOR_REQUIRED/);
  await assert.rejects(value(player.db,"footlink_private.direct_gate_error()"),{code:"42501"});
  await root.query("insert into footlink_private.operators values($1)",[op.id]);
  await assert.rejects(op.db.query("select * from footlink_private.launch_checks"),{code:"42501"});
  await assert.rejects(op.db.query("update footlink_private.launch_checks set safety=true"),{code:"42501"});
  await root.query("update auth.sessions set not_after=now() where id=$1",[op.sid]);
  await assert.rejects(release(),/OPERATOR_REQUIRED/);
  await assert.rejects(pulse(op.db),/OPERATOR_REQUIRED/);
  await assert.rejects(ready(),/OPERATOR_REQUIRED/);
  await assert.rejects(save(),/OPERATOR_REQUIRED/);
  await root.query("update auth.sessions set not_after=null where id=$1",[op.sid]);
  for(const proof of [null,""," ","\n\n","a","a".repeat(201),"http://example.invalid","010-1234-5678"]) {
    await assert.rejects(release(op.db,proof),/BAD_EVIDENCE/);
  }
  await assert.rejects(release(),/GATE_INCOMPLETE/);
  await control("mode","pilot","격리 운영");
  await assert.rejects(release(),/LISTED_REQUIRED/);
  await control("mode","listed","격리 운영");
  assert.deepEqual(await ready(),{manual:empty,automatic:healthy,checked_at:null});
  assert.deepEqual((await snapshot()).checks,{});
  for (const key of Object.keys(complete)) {
    await assert.rejects(save(op.db,{...complete,[key]:null}),/BAD_EVIDENCE/);
    const partial = {...complete,[key]:false};
    assert.equal(await save(op.db,partial),true);
    assert.deepEqual((await ready()).manual,partial);
    await assert.rejects(release(),/GATE_INCOMPLETE/);
  }
  assert.equal(await save(),true);
  const first = await ready();
  assert.ok(Number.isFinite(Date.parse(first.checked_at)));
  assert.deepEqual(first.manual,complete);
  assert.equal((await snapshot()).control.recruiting,false);
  await assert.rejects(control("start","5"),/GATE_INCOMPLETE/);
  assert.equal(await release(op.db,"신규 네 항목만 검증"),true);
  assert.deepEqual((await snapshot()).checks,{});
  await control("pause");
  await save(op.db,empty);
  for(let i=1;i<=15;i++) await approve("P"+String(i).padStart(2,"0"));
  for(const code of ["M01","S01","S02"]) await approve(code);
  assert.equal(Object.keys((await snapshot()).checks).length,18);
  assert.deepEqual((await ready()).manual,empty);
  await assert.rejects(release(),/GATE_INCOMPLETE/);
  await assert.rejects(control("start","5"),/BACKUP_REQUIRED/);
  await assert.rejects(control("start","100"),/INVALID_ACTION/);
  await control("check","S02");
  await assert.rejects(release(),/GATE_INCOMPLETE/);
  await approve("S02");
  await assert.rejects(control("start","30"),/GATE_INCOMPLETE/);
  const counters = await pulse(op.db);
  assert.equal(counters.signups,0);
  assert.equal(counters.signals.lookup_error,1);
  assert.equal(counters.signals.link,120);
  assert.equal(counters.open,false);
  await root.query("update footlink_private.launch_counts set minute=minute-15");
  assert.deepEqual((await pulse(op.db)).signals,{});
  assert.equal(await value(op.db,"public.launch_signal('link')"),true);
  assert.equal((await pulse(op.db)).signals.link,1);
  console.log("PASS launch monitor operator access, signal allowlist, per-minute cap and expired buckets");
  const before = await snapshot();
  assert.equal(before.verified_operators,1);
  assert.equal(before.control.direct_release,false);
  assert.equal(before.stats.supply_ready,false);
  await save();
  await root.query("insert into footlink_private.operators values($1)",[backup.id]);
  assert.deepEqual((await ready(backup.db)).manual,empty);
  await assert.rejects(release(backup.db),/GATE_INCOMPLETE/);
  await root.query("delete from footlink_private.operators where user_id=$1",[backup.id]);
  await root.query("grant select on footlink_private.operators to anon");
  assert.equal((await ready()).automatic.permissions,false);
  await assert.rejects(release(),/GATE_INCOMPLETE/);
  await root.query("revoke select on footlink_private.operators from anon");
  assert.deepEqual((await ready()).automatic,healthy);
  assert.equal(await release(),true);
  const current = await snapshot();
  assert.equal(current.control.direct_release,true);
  assert.equal(current.control.recruiting,true);
  assert.equal(current.control.stage,100);
  assert.equal(current.control.seats,100);
  assert.deepEqual(current.checks,before.checks);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.stage_history where decision='direct_open' and seats=100 and evidence='격리 승인 기록')"),1);
  await assert.rejects(release(),/PAUSE_REQUIRED/);
  await assert.rejects(control("start","30"),/PAUSE_REQUIRED/);
  console.log("PASS four independent operator checks and live permissions gate direct release, preserving staged evidence");

  const { token, links:[{ id:activeGroup }] } = await invite(99);
  const single = await control("invite");
  await assert.rejects(invite(1),/CAPACITY/);
  const anon = await open();
  await anon.query("set role anon");
  const preview = async () => (await value(anon,"public.group_invite_info($1)",token)).status;
  await root.query("update auth.sessions set not_after=now() where id in ($1,$2)",[op.sid,player.sid]);
  await assert.rejects(control("invite"),/OPERATOR_REQUIRED/);
  await assert.rejects(invite(1),/OPERATOR_REQUIRED/);
  assert.equal(await enroll(single),false);
  assert.equal((await join(token)).status,"identity");
  assert.equal(await preview(),"open");
  await root.query("update auth.sessions set not_after=null where id in ($1,$2)",[op.sid,player.sid]);
  // Even a single exposed contact column or an overbooked roster must block intake.
  await root.query("grant select(contact_link) on public.matches to authenticated");
  assert.equal((await ready()).automatic.permissions,false);
  assert.equal(await preview(),"closed");
  await assert.rejects(invite(1),/GATE_INCOMPLETE/);
  assert.equal(await enroll(single),false);
  await root.query("revoke select(contact_link) on public.matches from authenticated");
  const extra = randomUUID();
  await root.query("insert into footlink_private.members(user_id,consent_version) values($1,'2027-01-01.v2')",[extra]);
  assert.equal((await ready()).automatic.capacity,false);
  assert.equal((await join(token)).status,"closed");
  await root.query("delete from footlink_private.members where user_id=$1",[extra]);
  assert.equal(await preview(),"open");
  // A corrupted aggregate must close both kinds of invitations in real time.
  await root.query("update footlink_private.group_links set joined=1 where id=$1",[activeGroup]);
  assert.equal((await ready()).automatic.metrics,false);
  assert.equal(await value(player.db,"public.beta_invites_open()"),false);
  assert.equal((await value(player.db,"public.group_invite_info($1)",token)).status,"closed");
  await assert.rejects(invite(1),/GATE_INCOMPLETE/);
  await assert.rejects(control("invite"),/GATE_INCOMPLETE/);
  assert.equal((await join(token)).status,"closed");
  assert.equal(await enroll(single),false);
  await root.query("update footlink_private.group_links set joined=0 where id=$1",[activeGroup]);
  assert.deepEqual((await ready()).automatic,healthy);
  assert.equal(await value(player.db,"public.beta_invites_open()"),true);
  await root.query("insert into footlink_private.operators values($1)",[backup.id]);
  await root.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1",[op.id]);
  assert.equal((await ready(backup.db)).automatic.staff,false);
  await assert.rejects(invite(1),/OPERATOR_REQUIRED/);
  assert.equal(await value(player.db,"public.beta_invites_open()"),false);
  assert.equal((await join(token)).status,"closed");
  assert.equal(await enroll(single),false);
  await root.query("update auth.users set banned_until=null where id=$1",[op.id]);
  await root.query("delete from footlink_private.operators where user_id=$1",[backup.id]);
  // A malformed critical row without any game cannot be filed through beta_case.
  // Fail closed on this integrity issue, while scoped reports have their own suite.
  await root.query("insert into footlink_private.cases(reporter,kind,note) values($1,'safety','격리 시험')",[player.id]);
  assert.equal((await ready()).automatic.incidents,false);
  assert.equal((await snapshot()).safeguards_ok,false);
  assert.equal((await join(token)).status,"closed");
  assert.equal(await enroll(single),false);
  await assert.rejects(invite(1),/GATE_INCOMPLETE/);
  await assert.rejects(control("invite"),/GATE_INCOMPLETE/);
  await root.query("update footlink_private.cases set status='resolved'");
  assert.deepEqual((await ready()).automatic,healthy);
  assert.equal((await join(token)).status,"joined");
  assert.equal((await pulse(op.db)).signups,1);
  assert.equal((await pulse(op.db)).open,true);
  await control("pause");
  const paused = await snapshot();
  assert.deepEqual(paused.control,before.control);
  assert.equal(kept(1,paused),true);
  assert.equal((await value(player.db,"public.group_invite_info($1)",token)).status,"revoked");
  await assert.rejects(control("start","30"),/GATE_INCOMPLETE/);
  await assert.rejects(control("start","5"),/BACKUP_REQUIRED/);
  await root.query("insert into footlink_private.operators values($1)",[backup.id]);
  await control("start","5");
  const staged = (await snapshot()).control;
  await save(op.db,empty);
  assert.deepEqual((await snapshot()).control,staged);
  await save();
  await assert.rejects(release(),/PAUSE_REQUIRED/);
  await control("pause");
  await root.query("delete from footlink_private.operators where user_id=$1",[backup.id]);
  await release();
  const pending = await invite(2);
  const individual = await control("invite");
  const previous = await snapshot();
  await save(op.db,{...complete,contact:false});
  const stopped = await snapshot();
  assert.deepEqual(await value(root,`(select evidence::jsonb from footlink_private.stage_history
    where actor=$1 and decision='launch_checks' order by id desc limit 1)`,op.id),{...complete,contact:false});
  assert.equal(kept(1,stopped),true);
  assert.deepEqual(stopped.checks,previous.checks);
  assert.equal((await value(player.db,"public.group_invite_info($1)",pending.token)).status,"revoked");
  assert.equal(stopped.control.stage,staged.stage);
  assert.equal(stopped.control.stage_at,staged.stage_at);
  await assert.rejects(release(),/GATE_INCOMPLETE/);
  await save();
  assert.equal((await snapshot()).control.recruiting,false);
  await release();
  assert.equal((await value(backup.db,"public.group_invite_info($1)",pending.token)).status,"revoked");
  assert.equal(await enroll(individual,backup.db),false);
  await root.query("insert into footlink_private.members(user_id,consent_version) select gen_random_uuid(),'2027-01-01.v2' from generate_series(1,35)");
  await control("pause");
  const retained = await snapshot();
  assert.equal(kept(36,retained),true);
  assert.ok(retained.control.seats >= 36);
  assert.equal(retained.control.stage,5);
  await release();
  await assert.rejects(invite(65),/CAPACITY/);
  await invite(64);
  console.log("PASS direct signup rechecks staffing, safety, mixed quota, pause and recovery beyond earlier stage size");

  // Start a fresh roster through the operator actions and fill one shared link.
  await control("pause");
  for (const {id} of (await snapshot()).roster) await control("retire",id,"격리 시험 종료");
  assert.equal(kept(0,await snapshot()),true);
  await release();
  await assert.rejects(invite(101),/INVALID_ACTION/);
  const batch = await invite(100);
  const [{id:group,capacity,remaining}] = batch.links;
  assert.equal(capacity,100);
  assert.equal(remaining,100);
  assert.equal((await snapshot()).stats.reserved,100);
  await assert.rejects(control("invite"),/CAPACITY/);
  await assert.rejects(invite(1),/CAPACITY/);
  assert.equal((await join(batch.token,op.db)).status,"forbidden");
  // Reuse a bounded pool of loopback connections with a fresh synthetic Kakao
  // account/session for every attempt. The last wave races for one seat.
  const pool = await Promise.all(Array.from({length:11},() => open()));
  async function wave() {
    await Promise.all(pool.map(db=>account(root,db)));
    return Promise.all(pool.map(db=>join(batch.token,db)));
  }
  for (let i=0;i<9;i++) assert.ok((await wave()).every(x=>x.status==="joined"));
  assert.equal((await snapshot()).stats.reserved,1);
  assert.deepEqual((await ready()).automatic,healthy);
  const race = await wave();
  assert.equal(race.filter(x=>x.status==="joined").length,1);
  assert.equal(race.filter(x=>x.status==="full").length,10);
  assert.equal((await join(batch.token,pool[race.findIndex(x=>x.status==="joined")])).status,"member");
  assert.equal(await value(root,`(select count(distinct i.consumed_by)::int from footlink_private.invites i
    join footlink_private.consent_receipts c on c.user_id=i.consumed_by
    join public.profiles p on p.auth_user_id=i.consumed_by where i.group_id=$1)`,group),100);
  assert.equal((await pulse(op.db)).open,false);
  assert.equal((await ready()).automatic.capacity,true);
  await control("pause");
  assert.equal(kept(100,await snapshot()),true);
  await assert.rejects(release(),/CAPACITY/);
  console.log("PASS solo operator, one link, 110 distinct attempts, 100 memberships and profiles, one of 11 wins last seat");
} finally {
  await Promise.all(clients.map(db => db.end()));
}

function kept(count, model) {
  return model.control.direct_release === false && !model.control.recruiting &&
    model.stats.reserved === 0 && model.stats.invited === count;
}
