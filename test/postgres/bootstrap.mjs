import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";

const cluster = process.env.FOOTLINK_TEST_CLUSTER;
assert.match(cluster || "", /^\/tmp\/footlink-pg\.[A-Za-z0-9]{8}\/data$/);
async function connect(database) {
  const client = new Client({ host: "127.0.0.1", port: 15475, user: "postgres", database, ssl: false });
  await client.connect();
  assert.equal((await client.query("show data_directory")).rows[0].data_directory, cluster);
  return client;
}
const root = await connect("postgres");
try {
  await root.query("create database beta_lab");
  await root.query("create role anon nologin; create role authenticated nologin; create role service_role nologin");
} finally {
  await root.end();
}
const db = await connect("beta_lab");
try {
  await db.query(`
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean, banned_until timestamptz, deleted_at timestamptz);
    create table auth.sessions(id uuid primary key, user_id uuid not null, not_after timestamptz);
    create table auth.identities(user_id uuid not null, provider text not null);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims',true),'')::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith(".sql")).sort();
  const read = file => readFileSync(new URL(file, dir), "utf8");
  for (const file of files.filter(f => f < "20270101")) await db.query(read(file));
  const beta = files.filter(f => f.startsWith("20270101"));
  assert.equal(beta.length, 5);
  // Rehearse a failed cutover inside a disposable transaction before the real test.
  await db.query("begin");
  for (const file of beta) {
    const upgrade = file.endsWith("_beta_operational_guards.sql");
    if (upgrade) await db.query(readFileSync(new URL("legacy-settlement.sql", import.meta.url), "utf8"));
    await db.query(read(file).replace(/^begin;\s*$/mi, "").replace(/commit;\s*$/i, ""));
    if (upgrade) {
      const { rows } = await db.query("select confirmed,prepaid,refund_status from footlink_private.settlement_rows order by confirmed");
      assert.deepEqual(rows, [
        { confirmed: false, prepaid: true, refund_status: "unknown" },
        { confirmed: true, prepaid: true, refund_status: null },
      ]);
      console.log("PASS populated 17 to 18 preserves legacy prepayment and fills missing attendance");
    }
  }
  // Upgrade a populated database with a short-lived, already accepted request.
  // Rehearse rollback to the last release (not just an empty database).
  await db.query(`
    do $$
    declare member uuid:=gen_random_uuid(); owner_id uuid; game uuid; rid uuid;
    begin
      select m.id,p.auth_user_id into game,owner_id from public.matches m
        join public.profiles p on p.id=m.creator_profile_id where m.venue_confirmed limit 1;
      insert into footlink_private.members(user_id,consent_version) values(member,'2027-01-01');
      perform set_config('request.jwt.claim.sub',member::text,true);
      insert into public.profiles(auth_user_id,nickname,age,skill_level) values(member,'진행중',29,'mid');
      rid:=public.submit_match_request(game);
      perform set_config('request.jwt.claim.sub',owner_id::text,true);
      perform public.accept_match_request(rid);
      perform set_config('request.jwt.claim.sub',member::text,true);
    end $$;
  `);
  const legacy = async () => (await db.query(`
    select shared_at::text as original_deadline_base, id,
      public.beta_contact_status(array[id]) as visible
    from public.match_requests where status='accepted'
  `)).rows;
  const [before] = await legacy();
  assert.deepEqual(before.visible, { [before.id]: true });
  await db.query("savepoint current_release");
  const upgrades = files.filter(f => f >= "20270102");
  const releaseState = async () => (await db.query(`
    select to_jsonb(c) as control,
      (select jsonb_agg(t order by t.code) from footlink_private.checklist t) as checks,
      (select jsonb_agg(h order by h.id) from footlink_private.stage_history h) as history
    from footlink_private.control c
  `)).rows;
  let staged;
  for (const file of upgrades) {
    await db.query(read(file).replace(/^begin;\s*$/mi, "").replace(/commit;\s*$/i, ""));
    if (file.endsWith("_personal_direct_launch.sql")) {
      // Previous operators' attestations must survive but never prefill the four new answers.
      await db.query(`
        insert into footlink_private.checklist(code,checked_by,evidence)
          select 'P'||lpad(i::text,2,'0'),auth.uid(),'격리 검증 기록' from generate_series(1,15) i
          union all select code,auth.uid(),'격리 검증 기록' from unnest(array['M01','S01','S02']) code;
        insert into footlink_private.stage_history(actor,decision,seats,pilot,evidence)
          values(auth.uid(),'pause',5,false,'이전 기록');
      `);
      staged = await releaseState();
    }
  }
  assert.deepEqual(await releaseState(),staged);
  assert.equal((await db.query("select count(*)::int as n from footlink_private.launch_checks")).rows[0].n,0);
  assert.deepEqual(await legacy(), [{ ...before, visible: {} }]);
  assert.equal((await db.query("select single_step from public.match_requests where id=$1", [before.id])).rows[0].single_step, false);
  assert.equal((await db.query("select count(*)::int as n from footlink_private.settlement_rows where refund_status='unknown'")).rows[0].n, 1);
  await db.query(`select set_config('request.jwt.claim.sub',(
    select p.auth_user_id::text from public.profiles p join public.match_requests r
    on r.host_profile_id=p.id where r.id=$1),true)`, [before.id]);
  await db.query("select public.confirm_match_request($1)", [before.id]);
  assert.equal((await db.query("select status from public.match_requests where id=$1",[before.id])).rows[0].status,"confirmed");
  await db.query("rollback to savepoint current_release");
  assert.deepEqual(await legacy(), [before]);
  assert.equal((await db.query("select to_regprocedure('public.apply_to_match(uuid,integer,integer,text)') as rpc")).rows[0].rpc, null);
  assert.equal((await db.query("select to_regprocedure('public.launch_readiness()') as rpc")).rows[0].rpc,null);
  console.log("PASS legacy deadline preserved, unconfirmed contact removed, old confirmation supported, rollback to populated release", upgrades.length);
  const hasSchema = async () => (await db.query("select to_regnamespace('footlink_private') is not null as present")).rows[0].present;
  assert.equal(await hasSchema(), true);
  await db.query("rollback");
  assert.equal(await hasSchema(), false);
  assert.equal((await db.query("select to_regprocedure('public.beta_invites_open()') as rpc")).rows[0].rpc, null);
  assert.equal((await db.query("select to_regprocedure('public.beta_resolve_refund(uuid,text)') as rpc")).rows[0].rpc, null);
  for (const file of files.filter(f => f >= "20270101")) await db.query(read(file));
  assert.equal(await hasSchema(), true);
  assert.equal((await db.query("select recruiting from footlink_private.control")).rows[0].recruiting, false);
  console.log("PASS isolated migration rollback, replay and closed invitations", files.length);
} finally {
  await db.end();
}
