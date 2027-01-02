// Synthetic accounts in a disposable PostgreSQL cluster. No OAuth providers or hosted DB.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, clients, listing } = fixtures;
const value = async (db, expression, ...args) =>
  (await db.query("select " + expression + " as result", args)).rows[0].result;
const status = db => value(db, "public.open_signup_status()");
const consent = [true, "2027-01-01.v2", true, true];
const join = async (db, answers = consent, name = "가상가입") =>
  (await value(db, "public.open_signup($1,$2,$3,$4,$5,30,'mid')", ...answers, name)).status;

async function session(db, id, sid) {
  await db.query("set role authenticated");
  await value(db, "set_config('request.jwt.claim.sub',$1,false)", id);
  await value(db, "set_config('request.jwt.claims',$1,false)", JSON.stringify({ session_id: sid }));
}

async function account(root, connection) {
  const db = connection ?? await open(), id = randomUUID(), sid = randomUUID();
  await root.query("insert into auth.users values($1,$2,now(),false)", [id, id + "@example.invalid"]);
  await root.query("insert into auth.sessions values($1,$2,null)", [sid, id]);
  await root.query("insert into auth.identities values($1,'kakao')", [id]);
  await session(db, id, sid);
  return { db, id, sid };
}

try {
  const root = await open(), guest = await open();
  const op = await account(root), backup = await account(root);
  const host = await account(root), player = await account(root), outsider = await account(root);
  const control = (action, setting = null, proof = null) =>
    value(op.db, "public.beta_control($1,$2,$3)", action, setting, proof);
  const release = (db = op.db) => value(db, "public.direct_open('격리 검증 기록')");
  const seats = () => value(root, "jsonb_build_array(footlink_private.active_members(),footlink_private.reserved_invites())");
  const writes = id => value(root, `jsonb_build_array(
    (select count(*) from footlink_private.members where user_id=$1),
    (select count(*) from public.profiles where auth_user_id=$1),
    (select count(*) from footlink_private.consent_receipts where user_id=$1))`, id);

  await guest.query("set role anon");
  assert.equal(await status(guest), "closed");
  await assert.rejects(join(guest), { code: "42501" });
  await root.query("insert into footlink_private.operators values($1),($2)", [op.id, backup.id]);
  await assert.rejects(release(player.db), /OPERATOR_REQUIRED/);
  await assert.rejects(release(), /GATE_INCOMPLETE/);
  for (let i = 1; i <= 15; i++) await control("check", "P" + String(i).padStart(2,"0"), "격리 검증");
  await control("check", "M01", "격리 검증");
  await control("start", "5");
  assert.equal(await value(guest, "public.beta_invites_open()"), true);
  assert.equal(await status(guest), "closed");
  assert.equal(await join(player.db), "closed");
  await control("pause");
  await root.query("delete from footlink_private.operators where user_id=$1", [backup.id]);
  assert.equal(await value(op.db, "public.save_launch_checks(true,true,true,true)"), true);
  assert.equal(await release(), true);
  assert.equal(await status(guest), "open");
  assert.equal(await status(host.db), "open");
  assert.equal(await join(op.db), "forbidden");
  await assert.rejects(value(player.db, "public.beta_control('pause',null,null)"), /OPERATOR_REQUIRED/);
  const signature = "open_signup(boolean,text,boolean,boolean,text,integer,text)";
  for (const change of [
    "grant execute on function public." + signature + " to anon",
    "revoke execute on function footlink_private." + signature + " from authenticated",
  ]) {
    await root.query(change);
    assert.equal((await value(op.db, "public.launch_readiness()")).automatic.permissions, false);
    assert.equal(await status(guest), "closed");
    await root.query("revoke execute on function public." + signature + " from anon");
    await root.query("grant execute on function footlink_private." + signature + " to authenticated");
    assert.equal(await status(guest), "open");
  }
  console.log("PASS only the operator can open or pause signup, staged invitations do not open ordinary URLs");

  await session(outsider.db, outsider.id, player.sid);
  assert.equal(await join(outsider.db), "identity");
  await session(outsider.db, outsider.id, outsider.sid);
  await root.query("update auth.sessions set not_after=now() where id=$1", [outsider.sid]);
  assert.equal(await join(outsider.db), "identity");
  await root.query("update auth.sessions set not_after=null where id=$1", [outsider.sid]);
  await root.query("update auth.users set is_anonymous=true where id=$1", [outsider.id]);
  assert.equal(await join(outsider.db), "identity");
  await root.query("update auth.users set is_anonymous=false where id=$1", [outsider.id]);
  await root.query("delete from auth.identities where user_id=$1", [outsider.id]);
  assert.equal(await join(outsider.db), "identity");
  assert.deepEqual(await writes(outsider.id), [0,0,0]);
  for (const [index, answer] of [false, "2027-01-01", false, false].entries()) {
    const answers = [...consent];
    answers[index] = answer;
    assert.equal(await join(host.db, answers), "consent");
  }
  await assert.rejects(join(host.db, consent, "010-1234-5678"), /INVALID_PROFILE/);
  assert.deepEqual(await writes(host.id), [0,0,0]);
  assert.deepEqual(await seats(), [0,0]);
  console.log("PASS sessions, identities, current consent and profile validated without partial registrations");

  const secondTab = await open();
  await session(secondTab, host.id, host.sid);
  assert.deepEqual((await Promise.all([join(host.db), join(secondTab)])).sort(), ["joined","member"]);
  assert.equal(await join(host.db, consent, "이름변경"), "member");
  assert.deepEqual(await writes(host.id), [1,1,1]);
  assert.equal(await value(root, "(select nickname from public.profiles where auth_user_id=$1)", host.id), "가상가입");
  assert.equal(await value(root, "(select count(*)::int from footlink_private.invites)"), 0);
  assert.equal(await join(player.db), "joined");
  assert.equal((await value(player.db, "public.beta_status()")).enrolled, true);
  assert.equal(await join(backup.db), "joined");
  await root.query("update footlink_private.members set suspended=true where user_id=$1", [backup.id]);
  assert.equal(await join(backup.db), "forbidden");
  const roster = await value(root, "(select roster_id from footlink_private.members where user_id=$1)", backup.id);
  await control("retire", roster, "격리 검증 종료");
  assert.equal(await join(backup.db), "forbidden");
  assert.deepEqual(await writes(backup.id), [1,1,1]);
  assert.deepEqual(await seats(), [2,0]);
  console.log("PASS two tabs create one profile and receipt, suspension and retirement prevent re-entry");

  const pending = await account(root);
  await op.db.query("begin");
  await control("pause");
  const attempt = join(pending.db);
  await op.db.query("commit");
  assert.equal(await attempt, "closed");
  assert.equal(await status(guest), "closed");
  assert.equal(await join(pending.db), "closed");
  assert.deepEqual(await writes(pending.id), [0,0,0]);
  assert.equal(await join(player.db), "member");
  assert.equal((await value(player.db, "public.beta_status()")).enrolled, true);
  const match = await value(host.db, "public.beta_publish($1)", listing);
  const request = await value(player.db, "public.apply_to_match($1,1)", match);
  await value(host.db, "public.confirm_match_request($1)", request);
  assert.equal(await value(root, "(select status from public.match_requests where id=$1)", request), "confirmed");
  assert.equal(await release(), true);
  assert.equal(await join(pending.db), "joined");
  console.log("PASS pause blocks new registrations while existing members can still publish, apply and confirm, then reopen");

  // Real signup transactions for every seat, reusing only local database connections.
  const pool = await Promise.all(Array.from({ length: 20 }, () => open()));
  async function wave(size = pool.length) {
    const accounts = [];
    for (const db of pool.slice(0, size)) accounts.push(await account(root, db));
    return Promise.all(accounts.map(({ db }) => join(db)));
  }
  for (const size of [20,20,20,20,11]) assert.deepEqual(await wave(size), Array(size).fill("joined"));
  assert.deepEqual(await seats(), [94,0]);
  const group = await value(op.db, "public.group_invite_control('create',4,1,null,null)");
  const first = await wave();
  assert.equal(first.filter(s => s === "joined").length, 2);
  assert.equal(first.filter(s => s === "reserved").length, 18);
  assert.equal(await status(guest), "reserved");
  assert.deepEqual(await seats(), [96,4]);
  const invited = await Promise.all(Array.from({ length: 3 }, () => open()));
  for (const db of invited) await account(root, db);
  const [ordinary, ...viaLink] = await Promise.all([
    join(pool[first.indexOf("reserved")]),
    ...invited.map(db => value(db, "public.group_signup($1,true,'2027-01-01.v2',true,true,'단체가입',30,'mid')", group.token)),
  ]);
  assert.equal(ordinary, "reserved");
  assert.deepEqual(viaLink.map(result => result.status), ["joined","joined","joined"]);
  assert.deepEqual(await seats(), [99,1]);
  await value(op.db, "public.group_invite_control('revoke',null,null,null,$1)", group.links[0].id);
  assert.equal(await status(guest), "open");
  assert.deepEqual(await seats(), [99,0]);
  const last = await wave();
  assert.equal(last.filter(s => s === "joined").length, 1);
  assert.equal(last.filter(s => s === "full").length, 19);
  assert.equal(await status(guest), "full");
  assert.equal(await status(pool[last.indexOf("full")]), "full");
  assert.equal(await join(host.db), "member");
  assert.deepEqual(await seats(), [100,0]);
  assert.equal(await value(root, `(select count(distinct m.user_id)::int from footlink_private.members m
    join public.profiles p on p.auth_user_id=m.user_id
    join footlink_private.consent_receipts r on r.user_id=m.user_id
    where m.retired_at is null and r.adult and r.collection and r.sharing and r.version='2027-01-01.v2')`), 100);
  await control("pause");
  await assert.rejects(release(), /CAPACITY/);
  console.log("PASS reserved invitations protected under contention, one of 20 wins last seat, 100 active members");
} finally {
  await Promise.all(clients.map(db => db.end()));
}
