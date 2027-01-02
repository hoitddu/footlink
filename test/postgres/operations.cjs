// Run only after installing migrations in a new, disposable local beta_lab.
// No production data, Supabase environment variables, tokens, or network endpoints.
/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS fixture */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

/* eslint-enable @typescript-eslint/no-require-imports */

const clients = [];
const local = { host: "127.0.0.1", port: 15475, database: "beta_lab", user: "postgres" };
const contact = "01000000001";

async function connect(role, userId) {
  const { Client } = await import("pg");
  const db = new Client({ ...local, ssl: false, connectionTimeoutMillis: 3000, statement_timeout: 8000 });
  await db.connect();
  clients.push(db);
  const identity = await db.query("select current_database() db, host(inet_server_addr()) addr, inet_server_port() port");
  assert.deepEqual(identity.rows, [{ db: local.database, addr: local.host, port: local.port }]);
  if (role === "authenticated") await db.query("set role authenticated");
  else if (role === "anon") await db.query("set role anon");
  else assert.equal(role, "postgres");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? ""]);
  return db;
}

async function value(db, text, params) {
  const { rows } = await db.query(text, params);
  assert.equal(rows.length, 1, text);
  return Object.values(rows[0])[0];
}
function denied(promise) {
  return assert.rejects(promise, { code: "42501" });
}
function blocked(promise, reason) {
  return assert.rejects(promise, { code: "P0001", message: reason });
}

function profile(db, uid, name, age = 27) {
  return value(db, `
    insert into public.profiles (auth_user_id, nickname, age, preferred_mode, preferred_regions, preferred_sport,
      skill_level, phone_number, open_chat_link, default_contact_type, updated_at)
    values ($1,$2,$3,'solo','{수원}','futsal','mid','01000000002',null,'phone',now())
    on conflict (auth_user_id) do update set auth_user_id=excluded.auth_user_id, nickname=excluded.nickname,
      age=excluded.age, preferred_mode=excluded.preferred_mode, preferred_regions=excluded.preferred_regions,
      preferred_sport=excluded.preferred_sport, skill_level=excluded.skill_level, phone_number=excluded.phone_number,
      open_chat_link=excluded.open_chat_link, default_contact_type=excluded.default_contact_type, updated_at=excluded.updated_at
    returning id`, [uid, name, age]);
}

async function run() {
  const { PGHOST, PGPORT, PGDATABASE, PGUSER } = process.env;
  if (PGHOST !== local.host || PGPORT !== String(local.port) || PGDATABASE !== local.database || PGUSER !== local.user) {
    throw new Error("Requires the disposable local beta_lab PostgreSQL fixture on 127.0.0.1:15475");
  }
  const root = await connect("postgres");
  assert.equal(await value(root, "select count(*)::int from public.profiles"), 0, "requires a fresh database");
  const anon = await connect("anon");
  const admin = await actor();
  for (const uid of [admin.uid,randomUUID()]) {
    await root.query("insert into footlink_private.operators(user_id) values ($1)", [uid]);
    await root.query("insert into auth.users values ($1,$2,now(),false)", [uid,uid+"@example.invalid"]);
  }
  const stranger = await actor();
  await access(root, anon, admin, stranger);
  const people = await enrollment(root, anon, admin, stranger);
  const match = await supply(root, admin.db, people);
  await liveSupply(root, anon, admin.db, match);
  await moderation(anon, admin.db, people, stranger, match);
  await attendance(root, admin.db, people, match);
  await analytics(root, admin.db, people, stranger);
  await rights(admin.db, people);
  await settlement(root, anon, admin.db, people);
  await caseLimits(root, admin.db, people);
}

async function actor() {
  const uid = randomUUID();
  return { uid, db: await connect("authenticated", uid) };
}
function dashboard(db) {
  return value(db, "select public.beta_dashboard()");
}
function control(db, action, code = null, evidence = null) {
  return value(db, "select public.beta_control($1,$2,$3)", [action,code,evidence]);
}

function enroll(db, token, adult = true, consent = "2027-01-01.v2") {
  return value(db, "select public.beta_enroll($1,$2,$3,true,true)", [token, adult, consent]);
}
function status(db) {
  return value(db, "select public.beta_status()");
}
async function checkInvites(db, expected) {
  await db.query("begin read only");
  try {
    assert.equal(await value(db, "select public.beta_invites_open()"), expected);
  } finally {
    await db.query("rollback");
  }
}
function inbox(db) {
  return value(db, "select public.beta_inbox()");
}
function fileCase(db, kind, match = null, target = null, note = "테스트 요청") {
  return value(db, "select public.beta_case($1,$2,$3,$4)", [kind, match, target, note]);
}
function moderate(db, id, action, reply = "처리 중입니다") {
  return value(db, "select public.beta_moderate($1,$2,$3)", [id, action, reply]);
}
function event(db, type, match = null, reason = null) {
  return value(db, "select public.beta_event($1,$2,$3)", [type, match, reason]);
}
function attendanceList(db) {
  return value(db, "select public.beta_attendance_list()");
}
async function record(db, id, outcome, refunded = null) {
  const version = (await attendanceList(db)).find(row => row.request_id===id)?.version ?? 1;
  return value(db, "select public.beta_record_attendance($1,$2,$3,$4)", [id, outcome, refunded, version]);
}
async function stats(db, expected) {
  const result = (await dashboard(db)).stats;
  for (const [name, n] of Object.entries(expected)) assert.equal(result[name], n, name);
}

async function access(root, anon, admin, stranger) {
  assert.deepEqual(await value(root, "select proconfig from pg_proc where oid='public.set_updated_at()'::regprocedure"),
    ["search_path=pg_catalog"]);
  await denied(anon.query("select public.beta_resolve_refund($1,'refunded',1)", [randomUUID()]));
  await denied(stranger.db.query("select footlink_private.gate_error(5)"));
  await denied(stranger.db.query("select footlink_private.reserved_invites()"));
  for (const schema of ["public", "footlink_private"]) {
    const { rows } = await root.query(`
      select prosecdef, provolatile, proconfig, has_function_privilege('service_role', oid, 'execute') as service
      from pg_proc where oid = $1::regprocedure`, [schema + ".beta_invites_open()"]);
    assert.deepEqual(rows, [{
      prosecdef: schema === "footlink_private", provolatile: "s", proconfig: ["search_path=pg_catalog"], service: false,
    }]);
  }
  await checkInvites(anon, false);
  await checkInvites(stranger.db, false);
  for (const table of ["consent_receipts", "events", "attendance", "cases", "checklist", "control", "invites", "members", "supply", "settlement_rows"]) {
    for (const db of [anon, stranger.db, admin.db]) {
      await denied(db.query("select * from footlink_private." + table));
    }
  }
  await denied(dashboard(anon));
  await denied(control(anon, "pause"));
  await denied(hiddenHosts(anon));
  await denied(inbox(anon));
  await denied(attendanceList(anon));
  await denied(fileCase(anon, "access"));
  await denied(event(anon, "visit"));
  await denied(enroll(anon, "0000000000000000"));
  await denied(stranger.db.query("select footlink_private.metrics()"));
  await blocked(dashboard(stranger.db), "OPERATOR_REQUIRED");
  await blocked(control(stranger.db, "start", "5"), "OPERATOR_REQUIRED");
  await blocked(moderate(stranger.db, randomUUID(), "review"), "OPERATOR_REQUIRED");
  assert.deepEqual(await status(admin.db), { operator: true, enrolled: false, suspended: false });
  assert.deepEqual(await status(stranger.db), { operator: false, enrolled: false, suspended: false });
  assert.equal((await dashboard(admin.db)).control.recruiting, false);
  await root.query("insert into footlink_private.members(user_id,consent_version,suspended) values ($1,'2027-01-01',true)", [admin.uid]);
  await blocked(dashboard(admin.db), "OPERATOR_REQUIRED");
  await root.query("delete from footlink_private.members where user_id=$1", [admin.uid]);
  await stats(admin.db, { invited: 0, first_action_seconds: null, create_seconds: null, active_games: 0, known: 0 });
  console.log("PASS operator-only access, suspension, private tables, zero-denominator dashboard");
}

async function enrollment(root, anon, admin, stranger) {
  const db = admin.db;
  const invite = () => control(db, "invite");
  const start = (cap) => control(db, "start", String(cap));
  const check = (code, text = "격리 환경 검증") => control(db, "check", code, text);
  await blocked(invite(), "INVALID_ACTION");
  await blocked(start(5), "GATE_INCOMPLETE");
  await blocked(start(31), "INVALID_ACTION");
  await blocked(check("P16"), "INVALID_ACTION");
  await blocked(check("P01", contact), "BAD_EVIDENCE");
  for (let i = 1; i <= 15; i++) await check("P" + String(i).padStart(2, "0"));
  await blocked(start(5), "GATE_INCOMPLETE");
  await check("M01");
  assert.equal(Object.keys((await dashboard(db)).checks).length, 16);
  await start(5);
  await checkInvites(anon, true);
  await checkInvites(stranger.db, true);
  const revoked = await invite();
  await check("P02", "");
  assert.equal((await dashboard(db)).control.recruiting, false);
  await checkInvites(anon, false);
  await blocked(start(5), "GATE_INCOMPLETE");
  await check("P02");
  await start(5);
  assert.equal(await enroll(stranger.db, revoked), false);

  const expired = await invite();
  await control(db, "pause");
  await checkInvites(stranger.db, false);
  await blocked(invite(), "INVALID_ACTION");
  await start(5);
  assert.equal(await enroll(stranger.db, expired), false);
  const tokens = [];
  for (let i = 0; i < 4; i++) tokens.push(await invite());
  const other = await connect("authenticated", admin.uid);
  const last = await Promise.allSettled([invite(), control(other, "invite")]);
  assert.equal(last.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(last.find((r) => r.status === "rejected").reason.message, "CAPACITY");
  tokens.push(last.find((r) => r.status === "fulfilled").value);
  assert.equal(new Set(tokens).size, 5);
  await blocked(invite(), "CAPACITY");
  await checkInvites(anon, true);
  for (const token of tokens) {
    assert.match(token, /^[A-Z0-9]{16}$/);
    assert.ok(!JSON.stringify(await dashboard(db)).includes(token));
  }
  const one = tokens[0];
  assert.equal(await enroll(stranger.db, one, false), false);
  assert.equal(await enroll(stranger.db, one, null), false);
  assert.equal(await enroll(stranger.db, one, true, "invalid"), false);
  assert.equal(await enroll(stranger.db, null), false);
  assert.equal(await value(root, "select count(*)::int from footlink_private.members"), 0);
  const candidates = [await actor(), await actor()];
  const race = await Promise.all(candidates.map((p) => enroll(p.db, " " + one.toLowerCase() + " ")));
  assert.deepEqual([...race].sort(), [false, true]);
  const people = [candidates[race.indexOf(true)]];
  assert.equal(await enroll(stranger.db, one), false);
  for (const token of tokens.slice(1)) {
    const person = await actor();
    assert.equal(await enroll(person.db, token), true);
    people.push(person);
  }
  for (const [i, person] of people.entries()) {
    assert.equal((await status(person.db)).recovery, true);
    await root.query("insert into auth.users values ($1,$2,now(),false)", [person.uid, person.uid + "@example.invalid"]);
    assert.equal((await status(person.db)).enrolled, true);
    person.id = await profile(person.db, person.uid, "회원" + (i + 1), 19 + i);
  }
  await blocked(invite(), "CAPACITY");
  await stats(db, { invited: 5 });
  assert.equal((await dashboard(db)).control.recruiting, true);
  await checkInvites(anon, false);
  await checkInvites(stranger.db, false);
  console.log("PASS read-only invite status for anon and authenticated, reserved codes vs full membership");
  await blocked(start(10), "GATE_INCOMPLETE");
  await check("S01");
  await check("S02");
  await blocked(start(30), "GATE_INCOMPLETE");
  console.log("PASS P01-P15 and M01 gates, pause/revoke, adult consent, one-use invitation race, five-seat cap");
  return people;
}

async function supply(root, db, people) {
  await control(db, "check", "G01", "초대 승인 완료");
  await blocked(control(db, "start", "10"), "SUPPLY_INCOMPLETE");
  const games = [];
  const base = Date.now();
  let match;
  for (const [index, person] of people.entries()) {
    for (let round = 0; round < 2; round++) {
      const start = new Date(base + (1 + (index + round) % 3) * 86400000).toISOString();
      const id = await value(person.db, "select public.beta_publish($1::jsonb)", [{
        title: "수원 풋살장 " + index + "-" + round, address: "경기 수원시 영통구",
        lat: 37.25, lng: 127.03, start_at: start,
        fee: 12000, total_slots: 4, duration_minutes: 90, sport_type: "futsal", futsal_format: "5vs5",
        skill_level: "low", position_targets: [], contact_type: "phone", contact_link: contact,
        setting: "indoor", settlement: "onsite", note: "", venue_confirmed: true,
        venue_rules: "대관료 포함, 풋살화 착용", cancel_policy: "우천 취소 전액 환불",
      }]);
      games.push({ id, start, owner: person.id });
      if (!match) match = id;
    }
  }
  await stats(db, { active_games: 10, active_hosts: 5, days_covered: 3, largest_host: 2 });
  const shortage = async (snapshot) => {
    await stats(db, snapshot);
    await blocked(control(db, "start", "10"), "SUPPLY_INCOMPLETE");
    await blocked(control(db, "start", "30"), "SUPPLY_INCOMPLETE");
    assert.equal((await dashboard(db)).control.seats, 5);
  };
  await root.query("insert into footlink_private.holds(match_id) values ($1)", [match]);
  await shortage({ active_games: 9, active_hosts: 5 });
  await root.query("delete from footlink_private.holds where match_id=$1", [match]);
  const owner = (i, profile) => root.query("update public.matches set creator_profile_id=$1 where id=$2", [profile, games[i].id]);
  await owner(2, people[0].id);
  await owner(3, people[0].id);
  await shortage({ active_games: 10, active_hosts: 4, largest_host: 4 });
  await owner(3, games[3].owner);
  await owner(4, people[0].id);
  await owner(6, people[0].id);
  await shortage({ active_games: 10, active_hosts: 5, largest_host: 5 });
  await owner(6, games[6].owner);
  await stats(db, { active_hosts: 5, active_games: 10, largest_host: 4 });
  await control(db, "start", "10");
  await control(db, "start", "5");
  await owner(2, games[2].owner);
  await owner(4, games[4].owner);
  await root.query("update public.matches set start_at=$1", [games[0].start]);
  await shortage({ active_games: 10, active_hosts: 5, days_covered: 1 });
  for (const game of games) await root.query("update public.matches set start_at=$1 where id=$2", [game.start, game.id]);
  await blocked(control(db, "start", "30"), "STAGE_INCOMPLETE");
  await control(db, "start", "10");
  const cfg = (await dashboard(db)).control;
  assert.equal(cfg.recruiting, true);
  assert.equal(cfg.seats, 10);
  console.log("PASS supply metrics for 5 hosts and 10 fixtures over 3 days, S01/S02/G01 expansion to 10 without skipping straight to 30");
  return match;
}

async function liveSupply(root, anon, admin, match) {
  const newAccount = await actor();
  const code = await control(admin, "invite");
  await stats(admin, { supply_ready: true, reserved: 1, invited: 5 });
  await blocked(control(admin, "start", "5"), "CAPACITY_IN_USE");
  await root.query("insert into footlink_private.holds(match_id) values ($1)", [match]);
  await stats(admin, { supply_ready: false, active_games: 9 });
  await checkInvites(anon, false);
  await blocked(control(admin, "invite"), "SUPPLY_INCOMPLETE");
  assert.equal(await enroll(newAccount.db, code), false);
  await stats(admin, { reserved: 1, invited: 5 });
  await root.query("delete from footlink_private.holds where match_id=$1", [match]);
  await checkInvites(anon, true);
  assert.equal(await enroll(newAccount.db, code), true);
  await stats(admin, { supply_ready: true, reserved: 0, invited: 6 });
  await blocked(control(admin, "start", "5"), "CAPACITY_IN_USE");
  assert.equal((await dashboard(admin)).control.seats, 10);
  console.log("PASS live supply checks at lookup, issuance and redemption, capacity includes unused invites");
}

function hiddenHosts(db) {
  return value(db, "select public.beta_hidden_hosts()");
}

async function moderation(anon, admin, [host, player, peer], stranger, match) {
  const visible = async () => (await anon.query("select id from public.matches where id=$1", [match])).rowCount;
  const block = (db, target, flag) => value(db, "select public.beta_block($1,$2,$3)", [match, target, flag]);
  await blocked(fileCase(player.db, "fraud", match, peer.id), "NO_RELATION");
  await blocked(block(player.db, peer.id, true), "NO_RELATION");
  await blocked(fileCase(player.db, "money", match, host.id, contact), "INVALID_CASE");
  assert.equal(await block(player.db, host.id, true), true);
  assert.deepEqual(await hiddenHosts(host.db), [player.id]);
  assert.deepEqual(await hiddenHosts(player.db), [host.id]);
  assert.deepEqual((await inbox(player.db)).blocks, [{ id: host.id, nickname: "회원1" }]);
  assert.deepEqual((await inbox(host.db)).blocks, []);
  await block(host.db, player.id, false);
  assert.deepEqual(await hiddenHosts(player.db), [host.id]);
  await blocked(value(player.db, "select public.apply_to_match($1,1)", [match]), "NOT_ELIGIBLE");

  const token = await control(admin, "invite");
  await checkInvites(anon, true);
  const ticket = await fileCase(player.db, "money", match, host.id, "참가비 문의 테스트");
  assert.equal((await dashboard(admin)).control.recruiting, true);
  assert.equal((await dashboard(admin)).safeguards_ok, true);
  await checkInvites(anon, true);
  assert.equal(await visible(),1);
  await stats(admin, { unresolved_safety: 1, reserved: 1 });
  assert.deepEqual((await inbox(host.db)).cases, []);
  await blocked(moderate(host.db, ticket, "resolve"), "OPERATOR_REQUIRED");
  await blocked(moderate(admin, ticket, "resolve", contact), "INVALID_CASE");
  await block(player.db, host.id, false);
  assert.deepEqual(await hiddenHosts(player.db), []);
  await moderate(admin, ticket, "hold");
  assert.equal(await visible(), 0);
  await stats(admin, { active_games: 9 });
  const held = (await dashboard(admin)).cases.find((item) => item.id === ticket);
  assert.equal(held.held, true);
  assert.equal(held.status, "reviewing");
  assert.ok(!("reporter" in held));
  await blocked(value(peer.db, "select public.apply_to_match($1,1)", [match]), "MATCH_ON_HOLD");
  await blocked(moderate(admin, ticket, "release"), "SAFETY_REVIEW_PENDING");
  await moderate(admin, ticket, "resolve");
  await moderate(admin, ticket, "release");
  assert.equal(await visible(), 1);
  await moderate(admin, ticket, "suspend");
  assert.deepEqual(await status(host.db), { operator: false, suspended: true, enrolled: false });
  assert.equal(await visible(), 0);
  assert.equal(await event(host.db, "visit"), false);
  const appeal = await fileCase(host.db, "appeal");
  await moderate(admin, appeal, "restore");
  assert.equal((await status(host.db)).enrolled, true);
  assert.equal(await visible(), 1);
  await moderate(admin, appeal, "resolve");
  await moderate(admin, ticket, "resolve", "해결했습니다");
  const replies = (await inbox(player.db)).cases;
  assert.equal(replies.length, 1);
  assert.equal(replies[0].reply, "해결했습니다");
  assert.equal(replies[0].status, "resolved");
  assert.deepEqual(Object.keys(replies[0]).sort(), ["created", "id", "kind", "reply", "status"]);
  await stats(admin, { unresolved_safety: 0, active_games: 10, reserved: 1 });
  assert.equal((await dashboard(admin)).control.recruiting, true);
  await control(admin, "pause");
  assert.equal((await dashboard(admin)).control.recruiting, false);
  await control(admin, "start", "10");
  assert.equal(await enroll(stranger.db, token), false);
  console.log("PASS bidirectional block, private report, explicit emergency pause/revoke, hold/release, suspension and appeal");
}

async function attendance(root, admin, [host, ...players], match) {
  const ids = [];
  const [first, second, third] = players;
  for (const type of ["visit", "feed_ok", "filter", "card_click", "detail_open"]) {
    assert.equal(await event(first.db, type, type === "detail_open" ? match : null), true);
  }
  for (const player of players) {
    const id = await value(player.db, "select public.apply_to_match($1,1)", [match]);
    ids.push(id);
    if (ids.length <= 3) {
      await value(host.db, "select public.confirm_match_request($1)", [id]);
    }
  }
  await value(third.db, "select public.request_match_cancellation($1)", [ids[2]]);
  const queue = (await dashboard(admin)).cancellations;
  assert.deepEqual(queue.map((item) => item.id), [ids[2]]);
  await value(admin, "select public.cancel_match_request_confirmation($1)", [ids[2]]);
  assert.deepEqual((await dashboard(admin)).cancellations, []);
  assert.deepEqual(await attendanceList(host.db), []);
  await blocked(record(host.db, ids[0], "attended"), "NOT_HOST_OR_NOT_DUE");

  // Age only the test fixtures so observations span the product's reporting windows.
  await root.query("update public.matches set created_at=now()-interval '48 hours',start_at=now()-interval '1 hour' where id=$1", [match]);
  await root.query("update public.match_requests set created_at=now()-interval '27 hours' where match_id=$1", [match]);
  await root.query(`update footlink_private.audit set at=now()-interval '26 hours'
    where subject=any($1::uuid[]) and action in ('request_accepted','request_confirmed')`, [ids]);
  await root.query(`update footlink_private.events set occurred_at = occurred_at - interval '28 hours'
    where member_id=(select metric_id from footlink_private.members where user_id=$1)`, [first.uid]);
  await value(host.db, "select public.close_expired_matches()");
  const list = await attendanceList(host.db);
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((item) => item.request_id).sort(), ids.slice(0, 3).sort());
  for (const item of list) {
    const cancelled = item.request_id === ids[2];
    assert.equal(item.confirmed, !cancelled);
    assert.equal(item.outcome, cancelled ? "cancelled" : null);
    assert.equal(item.refunded, null);
    assert.deepEqual(Object.keys(item).sort(),
      ["can_edit_attendance", "cancellation_requested_at", "confirmed", "disputed", "match_id", "nickname", "outcome", "prepaid", "refund_status",
        "refunded", "request_id", "start_at", "title", "version"]);
    assert.equal(item.can_edit_attendance, !cancelled);
    assert.equal(item.prepaid, false);
    assert.equal(item.cancellation_requested_at, null);
    assert.equal(item.refund_status, null);
  }
  assert.deepEqual(await attendanceList(first.db), []);
  assert.deepEqual(await attendanceList(admin), []);
  await blocked(record(second.db, ids[0], "attended"), "NOT_HOST_OR_NOT_DUE");
  await blocked(record(host.db, ids[0], "attended", false), "INVALID_OUTCOME");
  await blocked(record(host.db, ids[0], "pending"), "INVALID_OUTCOME");
  await blocked(record(host.db, ids[2], "no_show"), "NOT_HOST_OR_NOT_DUE");
  await blocked(record(host.db, ids[3], "attended"), "NOT_HOST_OR_NOT_DUE");
  await stats(admin, { due: 2, known: 0, cancelled: 1, requests: 4 });
  assert.equal(await record(host.db, ids[0], "attended"), true);
  assert.equal(await record(host.db, ids[1], "no_show", false), true);
  assert.equal(await record(host.db, ids[2], "cancelled", true), true);
  await stats(admin, { due: 2, known: 2, no_show: 1, attended: 1, cancelled: 1, pending_refunds: 1 });
  assert.equal(await record(host.db, ids[1], "no_show", true), true);
  assert.equal((await attendanceList(host.db)).find((item) => item.request_id === ids[1]).refunded, true);
  await stats(admin, { pending_refunds: 0, known: 2, requests: 4, decidable: 4, responded: 3,
    eligible_posts: 1, first_reply: 1, feed_sessions: 1, card_opens: 1, eligible_details: 1, applications_from_details: 1 });
  const mine = await value(second.db, "select public.my_attendance()");
  assert.deepEqual(mine.map(row => row.request_id),[ids[1]]);
  const dispute = db => value(db,"select public.dispute_attendance($1,'출석 결과 정정 요청')",[ids[1]]);
  await blocked(dispute(first.db),"NOT_REQUESTER_OR_NOT_DUE");
  const disputeId = await dispute(second.db);
  await blocked(dispute(second.db),"NOT_REQUESTER_OR_NOT_DUE");
  assert.equal((await attendanceList(host.db)).find(row => row.request_id===ids[1]).disputed,true);
  await stats(admin, {due:1, known:1, disputed14:1, no_show:0});
  await moderate(admin,disputeId,"resolve");
  assert.equal((await value(second.db, "select public.my_attendance()"))[0].disputed,false);
  console.log("PASS private participant attendance history and corrections");
  console.log("PASS operator cancellation, host-only past attendance, refunds, 2/2 known and 1 cancelled, 3/4 timely responses");
}
async function analytics(root, admin, [host, player, other], stranger) {
  assert.equal(await event(stranger.db, "feed_ok"), false);
  assert.equal(await event(admin, "visit"), false);
  for (const args of [
    ["apply"], ["feed_ok", null, "filters"], ["detail_open", randomUUID()],
    ["feedback", null, contact], ["feedback", null, "bogus"], ["feed_empty", null, "bogus"],
    ["feed_error", randomUUID()], ["create_start", null, "text"],
  ]) assert.equal(await event(player.db, ...args), false);
  assert.equal(await event(player.db, "feedback", null, "fee"), true);
  assert.equal(await event(player.db, "feedback", null, "fee"), false);
  for (const reason of ["time", "distance", "level", "trust", "delay", "absence"]) {
    assert.equal(await event(player.db, "feedback", null, reason), true);
  }
  assert.equal(await event(player.db, "feed_error"), true);
  assert.equal(await event(player.db, "feed_empty", null, "filters"), true);
  assert.equal(await event(player.db, "feed_empty", null, "no_supply"), true);
  assert.equal(await event(player.db, "feed_ok"), true);
  assert.equal(await event(host.db, "create_start"), true);
  await root.query(`update footlink_private.events set occurred_at=(select min(created_at) from public.matches
    where creator_profile_id=$1 and status='open') - interval '90 seconds' where event='create_start'`, [host.id]);
  assert.equal(await event(other.db, "visit"), true);
  await root.query("update footlink_private.events set occurred_at=now()-interval '9 days' where member_id=(select metric_id from footlink_private.members where user_id=$1)", [other.uid]);
  assert.equal(await event(other.db, "visit"), true);
  await root.query("update footlink_private.events set occurred_at=now()-interval '6 days' where member_id=(select metric_id from footlink_private.members where user_id=$1) and occurred_at>now()-interval '1 hour'", [other.uid]);
  await stats(admin, {
    invited: 6, feedback_fee: 1, feedback_delay: 1, feedback_absence: 1, feed_error: 1, filtered_empty: 1, no_supply: 1,
    feed_sessions: 2, card_opens: 1, eligible_visitors: 1, returned_visitors: 1,
    create_sessions: 1, created_sessions: 1, create_seconds: 90,
  });
  assert.equal(await value(root, `select count(*)::int from footlink_private.events e
    left join footlink_private.members m on m.metric_id=e.member_id
    where m.metric_id is null or m.user_id=e.member_id`), 0);
  const report = JSON.stringify(await dashboard(admin));
  for (const secret of [host.uid, player.uid, other.uid, contact]) assert.ok(!report.includes(secret));
  console.log("PASS pseudonymous events, deduplication, funnel, session and return cohorts, empty/error categories");
}

async function rights(admin, [person, other]) {
  await blocked(fileCase(person.db, "deletion", randomUUID()), "INVALID_CASE");
  await blocked(fileCase(person.db, "unsupported"), "INVALID_KIND");
  await blocked(fileCase(person.db, "correction", null, null, " "), "INVALID_CASE");
  for (const type of ["access", "correction", "deletion"]) {
    const id = await fileCase(person.db, type);
    await blocked(moderate(admin, id, "hold"), "INVALID_ACTION");
    await moderate(admin, id, "review");
    if (type === "deletion") {
      await blocked(moderate(admin, id, "resolve", "검토 결과 안내"), "ERASURE_UNVERIFIED");
      assert.equal((await inbox(person.db)).cases.find(item => item.id === id).status, "reviewing");
      continue;
    }
    await moderate(admin, id, "resolve", "검토 결과 안내");
    const entry = (await inbox(person.db)).cases.find((item) => item.id === id);
    assert.equal(entry.reply, "검토 결과 안내");
    assert.equal(entry.status, "resolved");
    assert.equal((await inbox(other.db)).cases.some((item) => item.id === id), false);
  }
  assert.equal((await status(person.db)).enrolled, true);
  console.log("PASS private access, correction and deletion request workflow (requests only)");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await Promise.allSettled(clients.map((client) => client.end()));
});

async function settlement(root, anon, admin, [host, ...players]) {
  const resolve = async (db, id, resolution, version) => value(db, "select public.beta_resolve_refund($1,$2,$3)",
    [id, resolution, version ?? await value(root,"select version from footlink_private.attendance where request_id=$1",[id])]);
  const approve = (db, id) => value(db, "select public.cancel_match_request_confirmation($1)", [id]);
  const request = (db, id) => value(db, "select public.request_match_cancellation($1)", [id]);
  const entry = async id => (await attendanceList(host.db)).find(item => item.request_id === id);
  const game = await value(root, "select id from public.matches where creator_profile_id=$1 and status='open' limit 1", [host.id]);
  // Model a paid listing created before the on-site-only policy.
  await root.query("update public.matches set settlement='advance' where id=$1", [game]);
  const ids = [];
  for (const { db } of players) {
    const id = await value(db, "select public.apply_to_match($1,1)", [game]);
    ids.push(id);
    await value(host.db, "select public.confirm_match_request($1)", [id]);
  }
  const [early, late, deferred, active] = ids;
  for (const [i,id] of ids.slice(0,3).entries()) await request(players[i].db, id);
  await approve(host.db, early);
  await stats(admin, { unknown_refunds: 1, pending_refunds: 0 });
  const queue = (await dashboard(admin)).refunds;
  assert.equal(queue.length, 1);
  assert.deepEqual(Object.keys(queue[0]).sort(), ["id", "nickname", "prepaid", "refund_status", "start", "title", "version"]);
  assert.equal(queue[0].id, early);
  assert.equal(queue[0].refund_status, "unknown");
  assert.equal(queue[0].prepaid, true);
  assert.equal(await entry(early), undefined);
  await blocked(resolve(players[0].db, early, "refunded"), "NOT_HOST_OR_NOT_DUE");
  await blocked(resolve(admin, active, "refunded"), "NOT_HOST_OR_NOT_DUE");
  await blocked(resolve(host.db, early, "maybe"), "INVALID_REFUND");
  await denied(admin.query("select public.beta_resolve_refund($1,'pending')", [early]));
  const results = await Promise.allSettled([resolve(admin, early, "pending", queue[0].version),
    resolve(host.db, early, "pending", queue[0].version)]);
  assert.equal(results.filter(item=>item.status==="fulfilled").length,1);
  assert.equal(results.find(item=>item.status==="rejected").reason.message,"SETTLEMENT_CHANGED");
  await blocked(resolve(host.db, early, "refunded", queue[0].version), "SETTLEMENT_CHANGED");
  console.log("PASS concurrent refund updates permit one writer and reject any stale revision");
  await stats(admin, { pending_refunds: 1, unknown_refunds: 0 });

  // Request date is outside 14 days; game date is inside. Keep a historical
  // disputed no-show on one pending cancellation to verify KPI exclusion.
  await root.query("update public.match_requests set created_at=now()-interval '16 days', " +
    "cancellation_requested_at=case when cancellation_requested_at is not null then now()-interval '13 days' end where match_id=$1", [game]);
  await root.query("update public.matches set start_at=now()-interval '12 days' where id=$1", [game]);
  await root.query("update footlink_private.attendance set outcome='no_show' where request_id=$1", [late]);
  await value(host.db, "select public.close_expired_matches()");
  const checkClosed = async () => {
    const { rows } = await root.query("select status,remaining_slots from public.matches where id=$1", [game]);
    assert.deepEqual(rows, [{ status: "closed", remaining_slots: 1 }]);
    assert.equal(await value(anon, "select count(*)::int from public.matches where id=$1", [game]), 0);
  };
  await checkClosed();
  assert.deepEqual((await dashboard(admin)).cancellations.map(i=>i.id).sort(), [late,deferred].sort());
  assert.ok((await entry(late)).cancellation_requested_at);
  assert.equal((await entry(late)).can_edit_attendance, false);
  assert.equal((await entry(active)).can_edit_attendance, true);
  await root.query("update footlink_private.members set suspended=true where user_id=$1", [host.uid]);
  assert.equal((await entry(active)).can_edit_attendance, false);
  await blocked(record(host.db, active, "no_show", false), "NOT_HOST_OR_NOT_DUE");
  await blocked(resolve(host.db, early, "refunded"), "NOT_HOST_OR_NOT_DUE");
  assert.equal((await entry(active)).outcome, null);
  assert.equal((await entry(early)).refund_status, "pending");
  await root.query("update footlink_private.members set suspended=false where user_id=$1", [host.uid]);
  assert.equal((await entry(active)).can_edit_attendance, true);
  await blocked(request(players[3].db, active), "MATCH_NOT_OPEN");
  for (const outcome of ["attended","no_show","cancelled"]) {
    await blocked(record(host.db, late, outcome), "CANCELLATION_PENDING");
  }
  await blocked(resolve(admin, late, "refunded"), "CANCELLATION_PENDING");
  await blocked(approve(players[2].db, late), "HOST_FORBIDDEN");
  await stats(admin, { due: 3, known: 2, no_show: 1, cancelled: 2 });
  assert.equal(await record(host.db, active, "attended"), true);
  await stats(admin, { due: 3, known: 3, attended: 2, week_previous: 1 });
  await approve(host.db, late);
  await blocked(approve(admin, late), "CANCELLATION_NOT_REQUESTED");
  await checkClosed();
  await stats(admin, { unknown_refunds: 1, pending_refunds: 1, cancelled: 3 });
  await record(host.db, late, "cancelled", null);
  assert.equal((await entry(late)).refund_status, "not_required");
  await stats(admin, { unknown_refunds: 0, pending_refunds: 1 });

  await record(host.db, active, "no_show", false);
  await root.query("update public.match_requests set cancellation_requested_at=now()-interval '62 days' " +
    "where match_id=$1 and cancellation_requested_at is not null", [game]);
  await root.query("update public.matches set start_at=now()-interval '61 days' where id=$1", [game]);
  assert.equal((await entry(active)).confirmed, true);
  assert.equal((await entry(active)).can_edit_attendance, false);
  await blocked(record(host.db, active, "attended"), "NOT_HOST_OR_NOT_DUE");
  await resolve(host.db, active, "not_required");
  assert.equal(await entry(active), undefined);
  assert.equal(await entry(late), undefined);
  assert.equal((await entry(early)).refund_status, "pending");
  assert.ok((await entry(deferred)).cancellation_requested_at);
  assert.equal((await entry(deferred)).can_edit_attendance, false);
  await blocked(record(host.db, early, "cancelled", true), "NOT_HOST_OR_NOT_DUE");
  await approve(admin, deferred);
  await checkClosed();
  assert.equal((await entry(deferred)).refund_status, "unknown");
  await stats(admin, { unknown_refunds: 1, pending_refunds: 1 });
  assert.equal(await resolve(host.db, early, "refunded"), true);
  assert.equal(await resolve(admin, deferred, "not_required"), true);
  assert.equal(await entry(deferred), undefined);
  assert.deepEqual((await dashboard(admin)).refunds, []);
  await stats(admin, { unknown_refunds: 0, pending_refunds: 0 });
  assert.equal(await value(root, "select count(*)::int from footlink_private.audit " +
    "where subject=$1 and action='refund_not_required'", [deferred]), 1);
  console.log("PASS post-kickoff approvals, attendance by kickoff, durable prepaid refund queue and explicit decisions");
}

async function caseLimits(root, admin, [,host,,reporter]) {
  const game = await value(root, "select id from public.matches where creator_profile_id=$1 and status='open' limit 1", [host.id]);
  for (let i=0;i<10;i++) await fileCase(reporter.db,"access");
  await blocked(fileCase(reporter.db, "correction"), "RATE_LIMIT_HOUR");
  const beforeReports = (await dashboard(admin)).control;
  const hazards = ["fraud","harassment","money","privacy","safety"];
  const cases = [];
  for (let i=0;i<10;i++) cases.push(await fileCase(reporter.db, hazards[i%5], game, host.id));
  await blocked(fileCase(reporter.db,"safety",game,host.id), "RATE_LIMIT_HOUR");
  assert.deepEqual((await dashboard(admin)).control,beforeReports);
  const item = cases[0];
  await moderate(admin, item, "hold");
  await moderate(admin, item, "suspend");
  const age = async () => {
    await moderate(admin, item, "resolve");
    await root.query("update footlink_private.cases set updated_at=now()-interval '31 days' where id=$1", [item]);
    return (await dashboard(admin)).cases.find(c => c.id===item);
  };
  assert.equal((await age()).held, true);
  for (const id of cases.slice(1)) await moderate(admin, id, "resolve");
  await moderate(admin, item, "release");
  assert.equal((await age()).suspended, true);
  await moderate(admin, item, "restore");
  assert.equal(await age(), undefined);
  console.log("PASS separate critical case quota and retained active holds and suspensions");
}
