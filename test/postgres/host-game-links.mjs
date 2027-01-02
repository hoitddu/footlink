// Synthetic local PostgreSQL only. Fixtures enforce the disposable cluster and database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, clients, listing } = fixtures;
const value = async (db, expression, ...args) =>
  (await db.query("select " + expression + " as result", args)).rows[0].result;
const claims = (db, sid) => value(db, "set_config('request.jwt.claims',$1,false)", JSON.stringify({ session_id: sid }));
const consent = [true, "2027-01-01.v2", true, true];
const profile = ["초록별", 30, "mid"];
const join = (account, token, flags = consent, fields = profile) =>
  value(account.db, "public.group_signup($1,$2,$3,$4,$5,$6,$7,$8)", token, ...flags, ...fields);
const link = (account, game, action = "create") => value(account.db, "public.host_game_link($1,$2)", action, game);
const publish = (account, title, patch = {}) =>
  value(account.db, "public.beta_publish($1)", { ...listing, title, ...patch });

async function account(root, provider = "kakao") {
  const db = await open(), id = randomUUID(), sid = randomUUID();
  await root.query("insert into auth.users values($1,$2,now(),false)", [id,id+"@example.invalid"]);
  await root.query("insert into auth.sessions values($1,$2,null)", [sid,id]);
  await root.query("insert into auth.identities values($1,$2)", [id,provider]);
  await db.query("set role authenticated");
  await value(db, "set_config('request.jwt.claim.sub',$1,false)", id);
  await claims(db,sid);
  return { db, id, sid };
}
try {
  const root = await open(), guest = await open(), service = await open();
  await guest.query("set role anon");
  await service.query("set role service_role");
  const op = await account(root), host = await account(root), other = await account(root);
  const info = token => value(guest, "public.group_invite_info($1)", token);
  const pause = () => value(op.db, "public.beta_control('pause',null,null)");
  const direct = () => value(op.db, "public.direct_open('격리 검증')");
  const capacity = () => value(root, "jsonb_build_array(footlink_private.active_members(),footlink_private.reserved_invites())");
  const count = () => value(root, "(select count(*)::int from footlink_private.host_game_joins)");
  const resetRate = actor => root.query("update footlink_private.audit set at=now()-interval '2 hours' where actor=$1 and action='host_link_create'", [actor.id]);
  for (const db of [guest, service, op.db, host.db]) {
    for (const source of ["host_game_links", "host_game_joins"]) {
      await assert.rejects(db.query("select * from footlink_private."+source), { code:"42501" });
    }
    for (const call of ["reserved_group_info(null)", "reserved_group_join(null,null,null,null,null)",
      "group_invite_join(null,null,null,null,null)", "host_game_window(null,null)"]) {
      await assert.rejects(db.query("select footlink_private."+call), { code:"42501" });
    }
  }
  for (const db of [guest, service]) {
    await assert.rejects(link({ db }, randomUUID()), { code:"42501" });
  }
  await root.query("insert into footlink_private.operators values($1)", [op.id]);
  await value(op.db, "public.operator_host_signup($1,$2,$3,$4,$5,$6,$7)", ...consent, ...profile);
  const game = await publish(op, "운영자 경기");
  assert.equal((await link(op, game)).status, "closed");
  assert.equal((await link(other, game)).status, "forbidden");
  await value(op.db, "public.save_launch_checks(true,true,true,true)");
  assert.equal(await direct(), true);
  const first = await link(op, game);
  assert.match(first.token, /^[0-9a-f]{64}$/);
  assert.equal(first.capacity, 4);
  assert.equal(Date.parse(first.expiresAt), Date.parse(listing.start_at));
  const status = await link(op, game, "status");
  assert.equal(status.status, "active");
  assert.equal(status.token, undefined);
  assert.equal(await value(root, "(select venue_verified from public.matches where id=$1)", game), false);
  assert.equal(await value(root, "exists(select from footlink_private.pilot_games where id=$1)", game), false);
  assert.deepEqual(await info(first.token), { status:"open", matchId:game, expiresAt:first.expiresAt });
  assert.deepEqual(await capacity(), [1,0]);
  assert.equal((await join(op, first.token)).status, "forbidden");
  assert.deepEqual(await join(host, first.token), { status:"joined", matchId:game });
  assert.equal((await join(host, first.token)).status, "member");
  assert.deepEqual(await capacity(), [2,0]);
  assert.equal(await count(), 1);
  assert.equal(await value(root,"exists(select from public.match_requests where match_id=$1)",game), false);
  const owner = await value(root,"(select creator_profile_id from public.matches where id=$1)",game);
  await value(host.db, "public.beta_block($1,$2,true)",game,owner);
  assert.equal((await join(host,first.token)).status, "forbidden");
  await value(host.db, "public.beta_block($1,$2,false)",game,owner);
  await value(host.db, "public.beta_case('privacy',$1,$2,'관련 당사자 보호 검증')",game,owner);
  assert.equal((await join(host,first.token)).status, "forbidden");
  assert.equal((await info(first.token)).status, "open");
  console.log("PASS operator host before independent review, no venue endorsement or reservation, idempotent signup, no application");

  const match = await publish(host, "일반 총무 경기", { total_slots:1, start_at:new Date(Date.now()+4*86400000).toISOString() });
  assert.equal((await link(op, match)).status, "forbidden");
  assert.equal((await link(other, match, "revoke")).status, "forbidden");
  await claims(host.db, other.sid);
  assert.equal((await link(host, match)).status, "forbidden");
  await claims(host.db, host.sid);
  const issued = await link(host, match);
  assert.ok(Date.parse(issued.expiresAt)-Date.now() <= 48*3600000+1000);
  assert.equal(issued.capacity, 2);
  const fresh = await link(host, match);
  assert.equal((await info(issued.token)).status, "revoked");
  assert.equal((await join(other, issued.token)).status, "revoked");
  await claims(other.db, randomUUID());
  assert.equal((await join(other, fresh.token)).status, "identity");
  await claims(other.db, other.sid);
  assert.equal((await join(await account(root,"email"), fresh.token)).status, "identity");
  for (const [i, bad] of [false,"old",null,false].entries()) {
    assert.equal((await join(other, fresh.token, consent.with(i,bad))).status, "consent");
  }
  await assert.rejects(join(other, fresh.token, consent, ["01000000002",30,"mid"]), /INVALID_PROFILE/);
  assert.deepEqual(await capacity(), [2,0]);
  assert.equal(await count(), 1);
  assert.equal(await value(root, "exists(select from footlink_private.consent_receipts where user_id=$1)", other.id), false);
  await root.query("update footlink_private.members set suspended=true where user_id=$1", [host.id]);
  assert.equal((await info(fresh.token)).status, "closed");
  assert.equal((await join(other, fresh.token)).status, "closed");
  await root.query("update footlink_private.members set suspended=false where user_id=$1", [host.id]);
  await root.query("update footlink_private.launch_checks set safety=false where user_id=$1", [op.id]);
  assert.equal((await info(fresh.token)).status, "closed");
  assert.equal((await link(host, match)).status, "closed");
  await root.query("update footlink_private.launch_checks set safety=true where user_id=$1", [op.id]);
  console.log("PASS host ownership, rotation, expiry bound, session, identity, adult consent, profile rollback, global and host gates");

  await value(op.db, "public.beta_control('invite',null,null)");
  const batch = await value(op.db, "public.group_invite_control('create',96,1,null,null)");
  assert.deepEqual(await capacity(), [2,97]);
  const players = await Promise.all(Array.from({ length:6 }, () => account(root)));
  const race = await Promise.all(players.map(player => join(player, fresh.token)));
  assert.equal(race.filter(result => result.status==="joined").length, 1);
  assert.equal(race.filter(result => result.status==="full").length, 5);
  assert.deepEqual(await capacity(), [3,97]);
  assert.deepEqual(await info(fresh.token), { status:"full",matchId:match });
  assert.equal((await link(op, game)).status, "full");
  assert.equal((await join(players[race.findIndex(row=>row.status==="joined")], fresh.token)).status, "member");
  await value(op.db, "public.group_invite_control('revoke',null,null,null,$1)", batch.links[0].id);
  const rotate = await link(host, match);
  assert.equal(rotate.joined, 1);
  assert.equal((await join(other, rotate.token)).status, "joined");
  assert.equal((await link(host, match)).status, "limit");
  assert.equal((await info(rotate.token)).status, "full");
  assert.deepEqual(await capacity(), [4,1]);
  console.log("PASS one winner for last unreserved seat with group and individual holds; rotation preserves the game allowance");

  const extra = await publish(host, "두 번째 경기", { total_slots:6 });
  const active = await link(host, extra);
  assert.equal(active.capacity,10);
  const users = await Promise.all(Array.from({ length:9 }, () => account(root,"google")));
  const decisions = await Promise.all(users.map(user => join(user,active.token)));
  assert.equal(decisions.filter(row=>row.status==="joined").length, 8);
  assert.equal(decisions.filter(row=>row.status==="full").length, 1);
  assert.equal((await link(host,extra)).status,"limit");
  await root.query("update footlink_private.host_game_joins set joined_at=now()-interval '25 hours'");
  assert.equal((await info(active.token)).status,"open");
  await link(host,extra);
  const last = await link(host,extra);
  await assert.rejects(link(host,extra),/RATE_LIMIT_HOUR/);
  assert.equal((await info(last.token)).status,"open");
  await link(op,extra,"revoke");
  assert.equal((await info(last.token)).status,"revoked");
  await resetRate(host);
  const edited = await link(host, extra);
  await value(host.db,"public.edit_listing($1,1,$2)",extra,{ ...listing, title:"수정한 경기", total_slots:6 });
  assert.equal((await info(edited.token)).status,"revoked");
  const held = await link(host,extra);
  await root.query("insert into footlink_private.holds(match_id) values($1)", [extra]);
  await root.query("delete from footlink_private.holds where match_id=$1", [extra]);
  assert.equal((await info(held.token)).status,"revoked");
  assert.equal((await info(first.token)).status,"open");
  const expired = await link(host,extra);
  await root.query("update footlink_private.host_game_links set created_at=now()-interval '2 days',expires_at=now()-interval '1 hour' where match_id=$1 and revoked_at is null", [extra]);
  assert.equal((await info(expired.token)).status,"expired");
  const beforePause = await link(host,extra);
  await pause();
  assert.equal((await info(beforePause.token)).status,"revoked");
  assert.equal((await link(host,extra)).status,"closed");
  await direct();
  assert.equal((await info(beforePause.token)).status,"revoked");
  const beforeClose = await link(host,extra);
  await root.query("update public.matches set status='matched',remaining_slots=0 where id=$1", [extra]);
  assert.equal((await info(beforeClose.token)).status,"revoked");
  assert.equal((await link(host,extra)).status,"unavailable");
  const toDelete = await publish(host, "삭제할 경기");
  const removed = await link(host,toDelete);
  await root.query("delete from public.matches where id=$1",[toDelete]);
  assert.equal((await info(removed.token)).status,"revoked");
  console.log("PASS rolling host quota, issuance throttle, independent revocation, edit, hold, expiry, pause, closure and deletion");
} finally {
  await Promise.all(clients.map(db=>db.end()));
}
