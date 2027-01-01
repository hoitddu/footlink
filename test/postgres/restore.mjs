// Compare only aggregate fixture state in a clean, loopback-only physical copy.
import assert from "node:assert/strict";
import { Client } from "pg";
const dir = process.env.FOOTLINK_TEST_CLUSTER;
assert.match(dir||"",/^\/tmp\/footlink-pg\.[A-Za-z0-9]{8}\/(data|restore)$/);
const db=new Client({host:"127.0.0.1",port:15475,user:"postgres",database:"beta_lab",ssl:false});
await db.connect();
try {
  assert.equal((await db.query("show data_directory")).rows[0].data_directory,dir);
  const counts=await db.query(`select
    (select count(*) from public.matches) games,
    (select sum(remaining_slots) from public.matches) remaining,
    (select count(*) from public.match_requests) requests,
    (select count(*) from public.match_requests where status='confirmed') confirmed,
    (select count(*) from footlink_private.alerts) alerts,
    (select count(*) from footlink_private.alerts where acknowledged_at is not null) acknowledged,
    (select count(*) from footlink_private.members) members,
    (select count(*) from footlink_private.consent_receipts) receipts,
    (select count(*) from footlink_private.holds) holds,
    (select count(*) from footlink_private.erasure_review where verified_at is not null) verified_erasure,
    (select count(*) from footlink_private.members where suspended) suspended,
    (select count(*) from footlink_private.control where recruiting) open`);
  console.log(JSON.stringify(counts.rows[0]));
} finally { await db.end(); }
