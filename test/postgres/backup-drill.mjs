// Test fixture, never a production backup entry point.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fixtures from "./fixtures.cjs";

const { open, clients, listing, member } = fixtures;
const drill = fileURLToPath(new URL("../../scripts/restore-drill.sh",import.meta.url));
const value = async (db,expr,...args) => (await db.query("select "+expr+" as result",args)).rows[0].result;
try {
  const root = await open();
  assert.equal(await value(root,"(select count(*)::int from auth.users)"),0);
  const nonce = randomUUID();
  await root.query("create table auth.footlink_drill_fixture(nonce uuid primary key)");
  await root.query("insert into auth.footlink_drill_fixture values($1)",[nonce]);
  const host = await member(root,"복구용 총무"), player = await member(root,"복구용 선수");
  const game = await value(host.db,"public.beta_publish($1)",listing);
  const req = await value(player.db,"public.apply_to_match($1,1)",game);
  await value(host.db,"public.confirm_match_request($1)",req);
  const owner = await value(root,"(select id from public.profiles where auth_user_id=$1)",host.uid);
  await value(player.db,"public.beta_case('safety',$1,$2,'복구 검증용 신고')",game,owner);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.holds)"),1);
  await root.query(`insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    select user_id,'enroll',consent_version,true,true,true from footlink_private.members`);
  // Populate exclusions with dummy material, after all alert-generating actions.
  const sid = randomUUID(), device = randomUUID(), link = randomUUID();
  await root.query("insert into auth.sessions values($1,$2,null)",[sid,host.uid]);
  await root.query("insert into footlink_private.alert_preferences(user_id,enabled) values($1,false)",[host.uid]);
  await root.query("insert into footlink_private.trust_opt_ins(user_id) values($1)",[host.uid]);
  await root.query("insert into footlink_private.push_config(hook) values('https://example.invalid/fixture')");
  await root.query(`insert into footlink_private.push_devices(id,owner_id,session_id,endpoint,p256dh,auth_key)
    values($1,$2,$3,'https://example.invalid/device','fixture','fixture')`,[device,host.uid,sid]);
  await root.query("insert into footlink_private.push_jobs(kind,device) values('test',$1)",[device]);
  await root.query(`insert into footlink_private.invites(token_hash,issued_by)
    values(sha256(convert_to('fixture','UTF8')),$1)`,[host.uid]);
  await root.query(`insert into footlink_private.group_links(token_hash,expires_at,capacity)
    values(sha256(convert_to('fixture','UTF8')),now()+interval '1 day',1)`);
  await root.query(`insert into footlink_private.host_game_links(id,host_id,match_id,token_hash,expires_at)
    values($1,$2,$3,sha256(convert_to('fixture','UTF8')),now()+interval '1 day')`,[link,owner,game]);
  await root.query("insert into footlink_private.host_game_joins(link_id) values($1)",[link]);

  const env = {...process.env,FOOTLINK_DRILL_NONCE:nonce};
  const denied = options => assert.throws(() => execFileSync("bash",[drill,...(options.args || [])],
    {env:{...env,...options.env},stdio:"ignore"}));
  denied({args:["unexpected.dump.gpg"]});
  denied({env:{PGHOST:"not-loopback.invalid"}});
  denied({env:{FOOTLINK_DRILL_NONCE:randomUUID()}});
  execFileSync("bash",[drill],{env,stdio:"inherit",timeout:120000});
  assert.equal(await value(root,"(select count(*)::int from auth.users)"),2);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.push_jobs)"),1);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.invites)"),1);
  console.log("PASS source retained, external targets and arbitrary archives denied");
} finally {
  await Promise.all(clients.map(db => db.end()));
}
