// Run only after installing migrations in a new, disposable local beta_lab.
// No production data, Supabase environment variables, tokens, or network endpoints.
/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS fixture */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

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

async function member(root, name) {
  const uid = randomUUID();
  await root.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,$2,now(),false)", [uid, uid+"@example.invalid"]);
  await root.query("insert into footlink_private.members(user_id, consent_version) values ($1,'2027-01-01.v2')", [uid]);
  const db = await connect("authenticated", uid);
  const id = await profile(db, uid, name);
  return { uid, id, db };
}

function publish(db, listing) {
  return value(db, "select public.beta_publish($1::jsonb)", [listing]);
}
function apply(db, id, message = "참가 희망") {
  return value(db, "select public.apply_to_match($1,1,1,$2)", [id, message]);
}
function accept(db, id) {
  return value(db, "select public.accept_match_request($1)", [id]);
}
function confirm(db, id) {
  return value(db, "select public.confirm_match_request($1)", [id]);
}
function contactStatus(db, ids) {
  return value(db, "select public.beta_contact_status($1::uuid[])", [ids]);
}
function released(db, ids) {
  return value(db, "select public.beta_contacts($1::uuid[])", [ids]);
}
function profiles(db, ids) {
  return value(db, "select public.beta_profiles($1::uuid[])", [ids]);
}
async function checkListing(db, id, status, remaining_slots) {
  const result = await db.query("select status,remaining_slots from public.matches where id=$1", [id]);
  assert.deepEqual(result.rows, [{ status, remaining_slots }]);
}
async function seedListing(root, owner, title, slots = 1) {
  return value(root, `
    insert into public.matches(creator_profile_id,mode,listing_type,title,region_slug,address,lat,lng,start_at,
      fee,total_slots,remaining_slots,min_group_size,max_group_size,skill_level,contact_type,contact_link,
      note,status,sport_type,duration_minutes,futsal_format,position_targets,setting,settlement,cancel_policy,venue_rules,venue_confirmed)
    values ($1,'solo','mercenary',$2,'suwon','경기 수원시 영통구',37.25,127.03,now()+interval '1 day',
      10000,$3,$3,1,1,'mid','phone',$4,'','open','futsal',90,'5vs5','{}','indoor','onsite','우천 환불','풋살화',true)
    returning id`, [owner, title, slots, contact]);
}

async function privacy(root, anon, host, other, applicant, outsider, match) {
  for (const db of [anon, host.db, applicant.db, outsider.db]) {
    await denied(db.query("select contact_link from public.matches"));
    await denied(db.query("select accepted_contact_link from public.match_requests"));
    await denied(db.query("select * from footlink_private.members"));
    await denied(db.query("select * from footlink_private.audit"));
    await denied(db.query("update public.matches set remaining_slots=0 where id=$1", [match]));
    await denied(db.query("insert into public.match_requests default values"));
  }
  await denied(anon.query("select nickname from public.profiles"));
  await denied(anon.query("select id from public.match_requests"));
  await denied(released(anon, []));
  await denied(contactStatus(anon, []));
  await denied(host.db.query("select * from footlink_private.contact_access('{}'::uuid[])"));
  await denied(apply(anon, match));
  await denied(publish(anon, {}));
  assert.equal(await value(host.db, "select count(*)::int from public.profiles"), 1);
  assert.equal(await value(host.db, "select auth_user_id from public.profiles"), host.uid);
  assert.equal((await applicant.db.query("update public.profiles set age=21 where id=$1", [host.id])).rowCount, 0);
  await denied(host.db.query("update public.profiles set role='captain' where id=$1", [host.id]));
  await blocked(profile(applicant.db, host.uid, "다른 사람"), "INVITE_REQUIRED");
  await blocked(profile(applicant.db, applicant.uid, "실험", 18), "INVALID_PROFILE");
  await blocked(profile(applicant.db, applicant.uid, contact), "INVALID_PROFILE");
  await checkListing(anon, match, "open", 1);
  assert.deepEqual(await profiles(anon, [host.id, applicant.id]), [{ id: host.id, nickname: "수원모집" }]);
  await blocked(apply(host.db, match), "OWN_MATCH_REQUEST_FORBIDDEN");
  await blocked(apply(applicant.db, match, contact), "PRIVATE_TEXT");

  const samePlayer = await connect("authenticated", applicant.uid);
  const [id, replay] = await Promise.all([apply(applicant.db, match), apply(samePlayer, match)]);
  assert.equal(id, replay);
  assert.equal(await value(root, "select count(*)::int from public.match_requests where match_id=$1", [match]), 1);
  assert.equal(await value(root, "select count(*)::int from footlink_private.audit where subject=$1 and action='apply'", [id]), 1);
  assert.deepEqual(await contactStatus(applicant.db, [id]), {});
  assert.deepEqual(await released(applicant.db, [id]), {});
  assert.deepEqual(await profiles(host.db, [applicant.id]), [{ id: applicant.id, nickname: "선수A", age: 20, skill_level: "mid" }]);
  assert.deepEqual(await profiles(outsider.db, [applicant.id]), []);
  assert.equal((await outsider.db.query("select id,message from public.match_requests where id=$1", [id])).rowCount, 0);
  await blocked(accept(outsider.db, id), "HOST_FORBIDDEN");
  await denied(applicant.db.query("select public.submit_match_request($1)", [match]));
  await blocked(accept(host.db, id), "USE_SINGLE_CONFIRMATION");
  // Simulate one application already in progress before the upgrade.
  await root.query("update public.match_requests set single_step=false where id=$1", [id]);
  await blocked(confirm(host.db, id), "REQUEST_NOT_ACCEPTED");
  await accept(host.db, id);
  await checkListing(anon, match, "open", 1);
  assert.deepEqual(await contactStatus(applicant.db, [id]), {});
  assert.deepEqual(await contactStatus(host.db, [id]), {});
  assert.deepEqual(await contactStatus(outsider.db, [id]), {});
  const reads = () => value(root, "select count(*)::int from footlink_private.audit where action='contact_read' and subject=$1", [id]);
  assert.equal(await reads(), 0);
  assert.deepEqual(await released(applicant.db, [id]), {});
  assert.equal(await reads(), 0);
  assert.deepEqual(await released(outsider.db, [id]), {});
  assert.deepEqual(await released(host.db, [id]), {});
  await blocked(value(host.db, "select public.cancel_host_match($1)", [match]), "MATCH_DELETE_HAS_ACCEPTED_REQUESTS");
  await root.query("insert into footlink_private.holds(match_id) values ($1)", [match]);
  assert.equal((await anon.query("select id from public.matches where id=$1", [match])).rowCount, 0);
  assert.deepEqual(await contactStatus(applicant.db, [id]), {});
  assert.deepEqual(await released(applicant.db, [id]), {});
  await blocked(confirm(host.db, id), "MATCH_ON_HOLD");
  await root.query("delete from footlink_private.holds where match_id=$1", [match]);
  await root.query("insert into footlink_private.blocks(actor,target) values ($1,$2)", [applicant.id,host.id]);
  assert.deepEqual(await contactStatus(applicant.db, [id]), {});
  assert.deepEqual(await released(applicant.db, [id]), {});
  await blocked(confirm(host.db, id), "NOT_ELIGIBLE");
  await root.query("delete from footlink_private.blocks where actor=$1", [applicant.id]);
  await root.query("update footlink_private.members set suspended=true where user_id=$1", [applicant.uid]);
  assert.deepEqual(await contactStatus(applicant.db, [id]), {});
  assert.deepEqual(await released(applicant.db, [id]), {});
  await blocked(confirm(host.db, id), "NOT_ELIGIBLE");
  await root.query("update footlink_private.members set suspended=false where user_id=$1", [applicant.uid]);

  await confirm(host.db, id);
  await checkListing(root, match, "matched", 0);
  assert.equal(await apply(applicant.db, match), id);
  assert.deepEqual(await contactStatus(applicant.db, [id]), { [id]: true });
  assert.deepEqual(await released(applicant.db, [id]), { [id]: contact });
  assert.equal(await reads(), 1);
  await root.query("insert into footlink_private.blocks(actor,target) values($1,$2)", [applicant.id,host.id]);
  assert.deepEqual(await released(applicant.db, [id]), {});
  await root.query("delete from footlink_private.blocks where actor=$1",[applicant.id]);
  await blocked(value(host.db, "select public.cancel_match_request_confirmation($1)", [id]), "CANCELLATION_NOT_REQUESTED");
  await blocked(value(outsider.db, "select public.request_match_cancellation($1)", [id]), "REQUESTER_FORBIDDEN");
  await value(applicant.db, "select public.request_match_cancellation($1)", [id]);
  await checkListing(root, match, "matched", 0);
  const approvals = await Promise.allSettled([host.db, other].map((db) =>
    value(db, "select public.cancel_match_request_confirmation($1)", [id])));
  assert.equal(approvals.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(approvals.find((r) => r.status === "rejected").reason.message, "CANCELLATION_NOT_REQUESTED");
  await checkListing(root, match, "open", 1);
  assert.deepEqual(await contactStatus(applicant.db, [id]), {});
  assert.deepEqual(await released(applicant.db, [id]), {});
  assert.equal(await value(root, "select status from public.match_requests where id=$1", [id]), "withdrawn");
  console.log("PASS self upsert, grants, RLS, restricted contacts, holds/blocks, single cancellation and reopening");
  return id;
}

// Prove overlap rather than relying on two promises that might run serially.
// A third session holds the parent lock until both independent hosts are queued.
async function race(root, host, other, a, b, round) {
  const id = await seedListing(root, host.id, "동시확정 " + round);
  const ids = await Promise.all([apply(a.db, id), apply(b.db, id)]);
  await checkListing(root, id, "open", 1);
  assert.deepEqual(await released(a.db, ids), {});
  assert.deepEqual(await released(b.db, ids), {});
  await root.query("begin");
  await root.query("select id from public.matches where id=$1 for update", [id]);
  const results = Promise.allSettled([confirm(host.db, ids[0]), confirm(other, ids[1])]);
  let queued = 0;
  try {
    const deadline = Date.now() + 3500;
    while (queued < 2 && Date.now() < deadline) {
      queued = await value(root, `select count(*)::int from unnest($1::int[]) as pid
        where cardinality(pg_blocking_pids(pid))>0`, [[host.db.processID, other.processID]]);
      if (queued < 2) await delay(5);
    }
  } finally {
    await root.query("rollback");
  }
  const attempts = await results;
  assert.equal(queued, 2, "both host transactions must be waiting on the lock");
  const winner = attempts.findIndex((r) => r.status === "fulfilled");
  assert.notEqual(winner, -1, "no winning transaction");
  assert.equal(attempts[1 - winner].status, "rejected");
  assert.equal(attempts[1 - winner].reason.message, "MATCH_NOT_OPEN");
  await checkListing(root, id, "matched", 0);
  const players = [a, b];
  for (let i = 0; i < players.length; i++) {
    const status = await value(root, "select status from public.match_requests where id=$1", [ids[i]]);
    assert.equal(status, i === winner ? "confirmed" : "expired");
    assert.deepEqual(await released(players[i].db, ids), i === winner ? { [ids[i]]: contact } : {});
  }
  assert.equal(await value(root, "select accepted_contact_link from public.match_requests where id=$1", [ids[1-winner]]), null);
}

async function overlays(anon, owner, outsider, id) {
  for (const table of ["notification_reads", "request_activity_dismissals"]) {
    await denied(anon.query("select profile_id from public." + table));
    for (const role of ["anon", "authenticated"]) {
      assert.equal(await value(owner.db, "select has_table_privilege($1,$2,'TRUNCATE')", [role, "public." + table]), false);
    }
  }
  const mark = `insert into public.notification_reads(profile_id,notification_id,read_at,created_at)
    values ($1,$2,now(),now()) on conflict (profile_id,notification_id)
    do update set profile_id=excluded.profile_id, notification_id=excluded.notification_id,
      read_at=excluded.read_at, created_at=excluded.created_at`;
  const hide = `insert into public.request_activity_dismissals(profile_id,request_id,dismissed_at)
    values ($1,$2,now()) on conflict (profile_id,request_id)
    do update set profile_id=excluded.profile_id, request_id=excluded.request_id, dismissed_at=excluded.dismissed_at`;
  for (let i = 0; i < 2; i++) {
    await owner.db.query(mark, [owner.id, id + ":expired"]);
    await owner.db.query(hide, [owner.id, id]);
  }
  await denied(outsider.db.query(mark, [owner.id, "unrelated"]));
  await denied(outsider.db.query(hide, [outsider.id, id]));
  for (const table of ["notification_reads", "request_activity_dismissals"]) {
    const sql = "select count(*)::int from public." + table;
    assert.equal(await value(owner.db, sql), 1);
    assert.equal(await value(outsider.db, sql), 0);
  }
  console.log("PASS notification/dismissal grants and RLS, upsert replay");
}

async function expiry(root, anon, host, a, b) {
  const match = await seedListing(root, host.id, "기한검증", 2);
  await root.query("update public.matches set venue_confirmed=false where id=$1", [match]);
  await blocked(apply(a.db, match), "MATCH_NOT_OPEN");
  await root.query("update public.matches set venue_confirmed=true where id=$1", [match]);
  const expired = await apply(a.db, match);
  await root.query("update public.match_requests set single_step=false where id=$1", [expired]);
  await accept(host.db, expired);
  await root.query("update public.match_requests set shared_at=now()-interval '60 minutes' where id=$1", [expired]);
  assert.deepEqual(await contactStatus(a.db, [expired]), {});
  assert.deepEqual(await released(a.db, [expired]), {});
  await blocked(confirm(host.db, expired), "REQUEST_EXPIRED");
  await value(host.db, "select public.close_expired_matches()");
  assert.equal(await value(root, "select status from public.match_requests where id=$1", [expired]), "expired");
  await checkListing(root, match, "open", 2);

  const confirmed = await apply(a.db, match);
  assert.notEqual(confirmed, expired);
  await confirm(host.db, confirmed);
  const pending = await apply(b.db, match);
  await root.query("update public.matches set start_at=now()-interval '1 minute' where id=$1", [match]);
  assert.deepEqual(await released(a.db, [confirmed]), {});
  assert.equal((await anon.query("select id from public.matches where id=$1", [match])).rowCount, 0);
  await blocked(accept(host.db, pending), "MATCH_NOT_OPEN");
  await value(host.db, "select public.close_expired_matches()");
  await checkListing(root, match, "closed", 1);
  const history = await root.query("select status,accepted_contact_link from public.match_requests where id=any($1) order by status", [[pending,confirmed]]);
  assert.deepEqual(history.rows, [{ status: "confirmed", accepted_contact_link: null }, { status: "expired", accepted_contact_link: null }]);
  assert.equal(await value(host.db, "select public.close_expired_matches()"), 0);
  console.log("PASS legacy 60-minute expiry, reapply, kickoff revocation, sweep replay");
}

async function finish(root, host, a, b) {
  const match = await seedListing(root, host.id, "마감검증", 2);
  const confirmed = await apply(a.db, match);
  await confirm(host.db, confirmed);
  const pending = await apply(b.db, match);
  await value(host.db, "select public.cancel_host_match($1)", [match]);
  await checkListing(root, match, "matched", 1);
  assert.equal(await value(root, "select status from public.match_requests where id=$1", [pending]), "rejected");
  assert.deepEqual(await released(a.db, [confirmed]), { [confirmed]: contact });
  await value(a.db, "select public.request_match_cancellation($1)", [confirmed]);
  await value(host.db, "select public.cancel_match_request_confirmation($1)", [confirmed]);
  await checkListing(root, match, "matched", 2);
  await blocked(apply(b.db, match), "MATCH_NOT_OPEN");

  const other = await seedListing(root, host.id, "경기취소", 2);
  const ids = [await apply(a.db, other), await apply(b.db, other)];
  await confirm(host.db, ids[0]);
  await blocked(value(b.db, "select public.cancel_entire_match($1)", [other]), "MATCH_FORBIDDEN");
  await value(host.db, "select public.cancel_entire_match($1)", [other]);
  await checkListing(root, other, "cancelled", 1);
  assert.deepEqual(await released(a.db, ids), {});
  assert.deepEqual(await released(b.db, ids), {});
  assert.equal(await value(root, `select count(*)::int from public.match_requests
    where match_id=$1 and status='expired' and accepted_contact_link is null`, [other]), 2);
  console.log("PASS manual close stays closed, entire cancellation clears accepted and confirmed contacts");
}

async function singleStepProtection(root, anon, host) {
  const match = await seedListing(root, host.id, "당일 한 자리");
  await root.query("update public.matches set start_at=now()+interval '45 minutes',terms_version=2 where id=$1", [match]);
  const players = await Promise.all(Array.from({ length: 8 }, (_,i) => member(root, "당일선수"+i)));
  await blocked(apply(players[0].db, match), "TERMS_CHANGED");
  const ids = await Promise.all(players.map(p => value(p.db, "select public.apply_to_match($1,2)", [match])));
  const readable = async () => (await Promise.all(players.map(p => released(p.db, ids))))
    .filter(row => Object.keys(row).length).length;
  assert.equal(await readable(), 0);
  await blocked(confirm(players[0].db, ids[0]), "HOST_FORBIDDEN");
  await confirm(host.db, ids[0]);
  await blocked(confirm(host.db, ids[0]), "MATCH_NOT_OPEN");
  assert.equal(await readable(), 1);
  await checkListing(root, match, "matched", 0);
  assert.equal(await value(root, "select count(*)::int from public.match_requests where match_id=$1 and status='expired'", [match]), 7);
  const ticket = await value(players[0].db, "select public.beta_case('safety',$1,$2,'현장 안전 확인')", [match,host.id]);
  assert.equal(await readable(), 0);
  assert.equal((await anon.query("select id from public.matches where id=$1",[match])).rowCount, 0);
  assert.equal(await value(players[0].db,"select on_hold from public.matches where id=$1",[match]), true);
  await blocked(value(players[1].db, "select public.apply_to_match($1,2)", [match]), "MATCH_ON_HOLD");
  const operator = randomUUID();
  await root.query("insert into footlink_private.operators(user_id) values($1)",[operator]);
  await root.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,$2,now(),false)",[operator,operator+"@example.invalid"]);
  const admin = await connect("authenticated", operator);
  const moderate = action => value(admin, "select public.beta_moderate($1,$2,'운영자 확인')",[ticket,action]);
  await blocked(moderate("release"),"SAFETY_REVIEW_PENDING");
  await moderate("resolve");
  assert.equal(await readable(), 0);
  await moderate("release");
  assert.equal(await readable(), 1);
  assert.equal(await value(root,"select recruiting from footlink_private.control"), false);
  console.log("PASS stale terms blocked, 1 of 8 confirmed at T-45, 0/1/0/1 contacts before/after/held/released");
}

async function run() {
  const { PGHOST, PGPORT, PGDATABASE, PGUSER } = process.env;
  if (PGHOST !== local.host || PGPORT !== String(local.port) || PGDATABASE !== local.database || PGUSER !== local.user) {
    throw new Error("Requires the disposable local beta_lab PostgreSQL fixture on 127.0.0.1:15475");
  }
  const root = await connect("postgres");
  assert.equal(await value(root, "select count(*)::int from public.profiles"), 0, "requires a fresh database");
  const anon = await connect("anon");
  const uid = randomUUID();
  const outsider = await connect("authenticated", uid);
  await blocked(profile(outsider, uid, "미가입"), "INVITE_REQUIRED");
  await blocked(publish(outsider, {}), "INVITE_REQUIRED");
  const host = await member(root, "수원모집");
  assert.equal(await profile(host.db, host.uid, "수원모집"), host.id);
  const other = await connect("authenticated", host.uid);
  const [a,b] = [await member(root, "선수A"), await member(root, "선수B")];
  const listing = {
    title: "실내 풋살장", address: "경기 수원시 영통구", lat: 37.25, lng: 127.03,
    start_at: new Date(Date.now() + 86400000).toISOString(), fee: 10000, total_slots: 1, duration_minutes: 90,
    sport_type: "futsal", futsal_format: "5vs5", skill_level: "low", position_targets: ["goalkeeper"],
    contact_type: "phone", contact_link: contact, setting: "indoor", settlement: "onsite", note: "",
    venue_confirmed: true, venue_rules: "대관료 포함, 풋살화 착용", cancel_policy: "우천 취소 전액 환불",
  };
  for (const patch of [{ venue_confirmed: false }, { venue_rules: "" }, { cancel_policy: " " },
    { fee: 0, settlement: "advance" }, { fee: 10000, settlement: "advance" },
    { title: contact }, { note: "test@example.com" }, { duration_minutes: 31 }]) {
    await blocked(publish(host.db, { ...listing, ...patch }), "INVALID_LISTING");
  }
  const [match, duplicate] = await Promise.all([publish(host.db, listing), publish(other, { ...listing, title: "  실내 풋살장 " })]);
  assert.equal(duplicate, match);
  assert.equal(await value(root, "select count(*)::int from public.matches"), 1);
  assert.equal(await value(root, "select count(*)::int from footlink_private.audit where action='publish'"), 1);
  assert.equal(await value(root, "select skill_level from public.matches where id=$1", [match]), "low");
  const request = await privacy(root, anon, host, other, a, b, match);
  await overlays(anon, a, b, request);
  await expiry(root, anon, host, a, b);
  await finish(root, host, a, b);
  await singleStepProtection(root, anon, host);
  for (let i = 1; i <= 5; i++) await publish(host.db, { ...listing, title: "등록한도 " + i });
  await blocked(publish(host.db, { ...listing, title: "등록한도 초과" }), "RATE_LIMIT_HOUR");
  assert.equal(await publish(host.db, listing), match);
  console.log("PASS listing validation, idempotent publish and hourly limit");

  // Distinct pairs keep each test member below the real application rate limit.
  for (let pair = 0; pair < 3; pair++) {
    const first = await member(root, "동시A" + pair);
    const second = await member(root, "동시B" + pair);
    for (let n = 0; n < 10; n++) await race(root, host, other, first, second, pair * 10 + n);
  }
  console.log("PASS 30/30 overlapped confirmations: 30 winners, 30 expired, no overbooking or stale links");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await Promise.allSettled(clients.map((client) => client.end()));
});
