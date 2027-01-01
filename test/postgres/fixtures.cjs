// Disposable loopback PostgreSQL only. Nothing leaves this database.
/* eslint-disable @typescript-eslint/no-require-imports -- isolated Node fixture */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
/* eslint-enable @typescript-eslint/no-require-imports */
const clients = [];
const cluster = process.env.FOOTLINK_TEST_CLUSTER;
assert.match(cluster || "", /^\/tmp\/footlink-pg\.[A-Za-z0-9]{8}\/data$/);

async function open() {
  const db = new Client({ host: "127.0.0.1", port: 15475, database: "beta_lab", user: "postgres",
    ssl: false, connectionTimeoutMillis: 3000, statement_timeout: 6000 });
  await db.connect();
  clients.push(db);
  assert.equal((await db.query("show data_directory")).rows[0].data_directory, cluster);
  return db;
}

async function member(root, name, uid=randomUUID()) {
  const db = await open();

  await root.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,$2,now(),false)", [uid, uid+"@example.invalid"]);
  await root.query("insert into footlink_private.members(user_id,consent_version) values($1,'2027-01-01.v2')", [uid]);
  await db.query("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
  await db.query(`insert into public.profiles (auth_user_id,nickname,age,preferred_mode,preferred_regions,preferred_sport,
    skill_level,phone_number,default_contact_type)
    values ($1,$2,27,'solo','{수원}','futsal','mid','01000000001','phone')`, [uid,name]);
  return { db, uid };
}

const listing = {
    title:"대조 구장", address:"경기 수원시 영통구", lat:37.25,lng:127.03,
    start_at:new Date(Date.now()+86400000).toISOString(),fee:10000,total_slots:2,duration_minutes:90,
    sport_type:"futsal",futsal_format:"5vs5",skill_level:"low",position_targets:[],
    contact_type:"phone",contact_link:"01000000002",setting:"indoor",settlement:"onsite",note:"",
    venue_confirmed:true,venue_rules:"대관료 포함",cancel_policy:"우천 취소",
    venue_verified:true,terms_version:13,
  };
module.exports={open,member,clients,listing};
