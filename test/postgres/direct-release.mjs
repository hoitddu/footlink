// Isolated, disposable database only. No real release, operator or invitation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, clients } = fixtures;
const value = async (db, expression, ...args) =>
  (await db.query("select " + expression + " as result", args)).rows[0].result;
async function account(root) {
  const db = await open(), id = randomUUID(), sid = randomUUID();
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
  const invite = n => value(op.db,"public.group_invite_control('create',$1,1,null,null)",n);
  const join = code => value(player.db,"public.group_signup($1,true,'2027-01-01.v2',true,true,'가상진입',30,'mid')",code);

  for (const role of ["anon","service_role"]) {
    const db = await open();
    await db.query("set role "+role);
    await assert.rejects(release(db),{code:"42501"});
    await assert.rejects(pulse(db),{code:"42501"});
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
  await assert.rejects(value(player.db,"footlink_private.direct_gate_error()"),{code:"42501"});
  await root.query("insert into footlink_private.operators values($1)",[op.id]);
  await root.query("update auth.sessions set not_after=now() where id=$1",[op.sid]);
  await assert.rejects(release(),/OPERATOR_REQUIRED/);
  await assert.rejects(pulse(op.db),/OPERATOR_REQUIRED/);
  await root.query("update auth.sessions set not_after=null where id=$1",[op.sid]);
  for(const proof of [null,""," ","\n\n","a","a".repeat(201),"http://example.invalid","010-1234-5678"]) {
    await assert.rejects(release(op.db,proof),/BAD_EVIDENCE/);
  }
  await assert.rejects(release(),/GATE_INCOMPLETE/);
  await control("mode","pilot","격리 운영");
  await assert.rejects(release(),/LISTED_REQUIRED/);
  await control("mode","listed","격리 운영");
  for(let i=1;i<=15;i++) await approve("P"+String(i).padStart(2,"0"));
  for(const code of ["M01","S01","S02"]) await approve(code);
  await assert.rejects(release(),/BACKUP_REQUIRED/);
  await root.query("insert into footlink_private.operators values($1)",[backup.id]);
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
  assert.equal(before.control.direct_release,false);
  assert.equal(before.stats.supply_ready,false);
  assert.equal(await release(),true);
  const current = await snapshot();
  assert.equal(current.control.direct_release,true);
  assert.equal(current.control.recruiting,true);
  assert.equal(current.control.seats,30);
  assert.deepEqual(current.checks,before.checks);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.stage_history where decision='direct_open' and evidence='격리 승인 기록')"),1);
  await assert.rejects(release(),/PAUSE_REQUIRED/);
  await assert.rejects(control("start","30"),/PAUSE_REQUIRED/);
  console.log("PASS direct release requires live operator, approved procedure, full checks and backup, preserves all trial evidence");

  const token = (await invite(29)).token;
  await control("invite");
  await assert.rejects(invite(1),/CAPACITY/);
  await root.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1",[backup.id]);
  assert.equal(await value(player.db,"public.beta_invites_open()"),false);
  assert.equal((await join(token)).status,"closed");
  await root.query("update auth.users set banned_until=null where id=$1",[backup.id]);
  await root.query("insert into footlink_private.cases(reporter,kind,note) values($1,'safety','격리 시험')",[player.id]);
  assert.equal((await join(token)).status,"closed");
  await root.query("update footlink_private.cases set status='resolved'");
  assert.equal((await join(token)).status,"joined");
  assert.equal((await pulse(op.db)).signups,1);
  assert.equal((await pulse(op.db)).open,true);
  await control("pause");
  const paused = await snapshot();
  assert.deepEqual(paused.control,before.control);
  assert.equal(kept(1,paused),true);
  assert.equal((await value(player.db,"public.group_invite_info($1)",token)).status,"revoked");
  await assert.rejects(control("start","30"),/GATE_INCOMPLETE/);
  await control("start","5");
  const staged = (await snapshot()).control;
  await assert.rejects(release(),/PAUSE_REQUIRED/);
  await control("pause");
  await release();
  await invite(2);
  await control("check","P15");
  const stopped = await snapshot();
  assert.equal(kept(1,stopped),true);
  assert.equal(stopped.control.stage,staged.stage);
  assert.equal(stopped.control.stage_at,staged.stage_at);
  await assert.rejects(release(),/GATE_INCOMPLETE/);
  await approve("P15");
  await release();
  await root.query("insert into footlink_private.members(user_id,consent_version) select gen_random_uuid(),'2027-01-01.v2' from generate_series(1,10)");
  await control("pause");
  const retained = await snapshot();
  assert.equal(kept(11,retained),true);
  assert.ok(retained.control.seats >= 11);
  assert.equal(retained.control.stage,5);
  await release();
  await assert.rejects(invite(20),/CAPACITY/);
  await invite(19);
  console.log("PASS direct signup rechecks staffing, safety, mixed quota, pause and recovery beyond earlier stage size");
} finally {
  await Promise.all(clients.map(db => db.end()));
}

function kept(count, model) {
  return model.control.direct_release === false && !model.control.recruiting &&
    model.stats.reserved === 0 && model.stats.invited === count;
}
