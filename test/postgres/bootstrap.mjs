import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";

const cluster = process.env.FOOTLINK_TEST_CLUSTER;
assert.match(cluster || "", /^\/tmp\/footlink-pg\.[A-Za-z0-9]{8}\/data$/);
async function connect(database) {
  const client = new Client({ host: "127.0.0.1", port: 54375, user: "postgres", database, ssl: false });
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
