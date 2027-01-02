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
const link = (account, game, action="create", seats) => seats === undefined
  ? value(account.db,"public.match_invite_link($1,$2)",action,game)
  : value(account.db,"public.match_invite_link($1,$2,$3)",action,game,seats);
const legacy = (account,game) => value(account.db,"public.host_game_link('create',$1)",game);
const review = (account,game,verified=true,version=1) => value(account.db,"public.review_venue($1,$2,$3)",game,version,verified);
const status = (actor,game) => link(actor,game,"status");
const revoke = (actor,game) => link(actor,game,"revoke");
const rotate = (actor,game,seats,revision) =>
  value(actor.db,"public.match_invite_link('rotate',$1,$2,$3)",game,seats,revision);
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
  const resetRate = actor => root.query("update footlink_private.audit set at=now()-interval '2 hours' where actor=$1 and action='match_invite_create'", [actor.id]);
  const reviewer = await account(root);
  const groupId = token => value(root,"(select id from footlink_private.group_links where token_hash=sha256(convert_to($1,'UTF8')))",token);
  const issued = async (actor,match,seats) => {
    const result = await link(actor,match,"create",seats);
    assert.equal(result.status,"created");
    assert.equal(result.matchId,match);
    assert.equal(result.capacity,seats ?? 5);
    assert.equal(result.joined,0);
    assert.match(result.token,/^[0-9a-f]{64}$/);
    assert.match(result.revision,/^[0-9a-f-]{36}$/);
    const id = await groupId(result.token);
    assert.equal(id,result.revision);
    assert.equal(await value(root,`(select count(*)::int from footlink_private.invites
      where group_id=$1 and consumed_by is null and expires_at>now() and expires_at=$2)`,id,result.expiresAt),result.capacity);
    const current = await status(actor,match);
    assert.deepEqual(current,{status:"active",matchId:match,capacity:result.capacity,joined:0,
      available:result.available,expiresAt:result.expiresAt,revision:result.revision});
    assert.deepEqual(await info(result.token),{status:"open",matchId:match,expiresAt:result.expiresAt});
    return result;
  };
  for (const db of [guest,service,op.db,host.db]) {
    for (const source of ["host_game_links","host_game_joins","group_links","invites"]) {
      await assert.rejects(db.query("select * from footlink_private."+source),{code:"42501"});
    }
    for (const call of ["reserved_group_info(null)", "reserved_group_join(null,null,null,null,null)",
      "group_invite_join(null,null,null,null,null)", "host_game_window(null,null)",
      "member_invite_game(null,null)", "release_member_invites(null,null)"]) {
      await assert.rejects(db.query("select footlink_private."+call),{code:"42501"});
    }
  }
  for (const db of [guest,service]) {
    await assert.rejects(link({db},randomUUID()),{code:"42501"});
    await assert.rejects(legacy({db},randomUUID()),{code:"42501"});
  }
  await root.query("insert into footlink_private.operators values($1),($2)",[op.id,reviewer.id]);
  await value(op.db,"public.operator_host_signup($1,$2,$3,$4,$5,$6,$7)",...consent,...profile);
  const game = await publish(op,"운영자 경기");
  await assert.rejects(review(op,game),/REVIEW_UNAVAILABLE/);
  assert.equal((await link(other,game)).status,"forbidden");
  assert.equal((await legacy(op,game)).status,"forbidden");
  await value(op.db,"public.save_launch_checks(true,true,true,true)");
  await direct();
  assert.equal((await link(op,game)).status,"unverified");
  assert.equal(await value(root,"(select venue_verified from public.matches where id=$1)",game),false);
  assert.equal(await review(reviewer,game),true);
  assert.equal(await value(root,"exists(select from footlink_private.pilot_games where id=$1)",game),false);
  await pause();
  assert.equal((await link(op,game)).status,"closed");
  // A genuinely approved five-person stage may only reserve its four remaining seats.
  for (let i=1;i<=15;i++) {
    await value(op.db,"public.beta_control('check',$1,'격리 검증 기록')","P"+String(i).padStart(2,"0"));
  }
  await value(op.db,"public.beta_control('check','M01','격리 검증 기록')");
  await value(op.db,"public.beta_control('start','5',null)");
  assert.equal((await link(op,game)).status,"full");
  // A pilot that has no eligible public pilot games is still closed globally.
  await root.query("update footlink_private.control set pilot=true");
  try {
    assert.equal(await value(guest,"public.beta_invites_open()"),false);
    assert.equal((await link(op,game,"create",4)).status,"closed");
    assert.deepEqual(await capacity(),[1,0]);
  } finally {
    await root.query("update footlink_private.control set pilot=false");
  }
  const trial=await issued(op,game,4);
  assert.deepEqual(await capacity(),[1,4]);
  await pause();
  assert.equal((await info(trial.token)).status,"revoked");
  await direct();
  const owner = await value(root,"(select creator_profile_id from public.matches where id=$1)",game);
  // An old bearer must never admit someone outside the new physical reservations.
  const prior = "ab".repeat(32);
  await root.query(`insert into footlink_private.host_game_links(host_id,match_id,token_hash,expires_at)
    values($1,$2,sha256(convert_to($3,'UTF8')),now()+interval '1 hour')`,[owner,game,prior]);
  assert.equal((await info(prior)).status,"invalid");
  assert.equal((await join(other,prior)).status,"invalid");
  assert.equal((await legacy(op,game)).status,"forbidden");
  const first = await issued(op,game);
  assert.equal(Date.parse(first.expiresAt),Date.parse(listing.start_at));
  assert.equal(first.available,99);
  assert.deepEqual(await capacity(),[1,5]);
  assert.equal((await join(op,first.token)).status,"forbidden");
  assert.deepEqual(await join(host,first.token),{status:"joined",matchId:game});
  assert.deepEqual(await join(host,first.token),{status:"member",matchId:game});
  assert.deepEqual(await capacity(),[2,4]);
  assert.equal((await status(op,game)).joined,1);
  assert.equal(await value(root,"exists(select from public.match_requests where match_id=$1)",game),false);
  await value(host.db,"public.beta_block($1,$2,true)",game,owner);
  assert.equal((await join(host,first.token)).status,"forbidden");
  await value(host.db,"public.beta_block($1,$2,false)",game,owner);
  await value(host.db,"public.beta_case('privacy',$1,$2,'관련 당사자 보호 검증')",game,owner);
  assert.equal((await join(host,first.token)).status,"forbidden");
  assert.equal((await info(first.token)).status,"open");
  assert.equal((await revoke(reviewer,game)).status,"revoked");
  assert.deepEqual(await capacity(),[2,0]);
  console.log("PASS independent review for operator host, disabled legacy issuance and bearer, verified reservations, idempotent signup and pair protection");

  const match = await publish(host,"일반 총무 경기",{total_slots:1,start_at:new Date(Date.now()+4*86400000).toISOString()});
  assert.equal((await link(host,match)).status,"unverified");
  assert.equal(await review(op,match),true);
  for (const actor of [other,op]) {
    for (const action of ["create","rotate","status"]) assert.equal((await link(actor,match,action)).status,"forbidden");
  }
  assert.equal((await revoke(other,match)).status,"forbidden");
  await claims(host.db,other.sid);
  assert.equal((await link(host,match)).status,"forbidden");
  await claims(host.db,host.sid);
  for (const n of [null,-1,0,11]) assert.equal((await link(host,match,"create",n)).status,"invalid");
  assert.equal((await link(host,match,"unexpected")).status,"invalid");
  const early = Date.now();
  const previous = await issued(host,match,10);
  assert.ok(Date.parse(previous.expiresAt)>=early+3*86400000-1000);
  assert.ok(Date.parse(previous.expiresAt)<=Date.now()+3*86400000+1000);
  // A stale tab cannot rotate an existing link by accidentally repeating create.
  assert.deepEqual(await link(host,match),{status:"exists",matchId:match});
  assert.equal((await link(host,match,"rotate",5)).status,"exists");
  assert.equal((await rotate(host,match,5,randomUUID())).status,"exists");
  assert.equal((await status(host,match)).revision,previous.revision);
  assert.equal((await info(previous.token)).status,"open");
  assert.deepEqual(await capacity(),[2,10]);
  const tab = {db:await open()};
  await tab.db.query("set role authenticated");
  await value(tab.db,"set_config('request.jwt.claim.sub',$1,false)",host.id);
  await claims(tab.db,host.sid);
  const rotations = await Promise.all([host,tab].map(actor=>rotate(actor,match,5,previous.revision)));
  assert.deepEqual(rotations.map(row=>row.status).sort(),["created","exists"]);
  assert.deepEqual(rotations.find(row=>row.status==="exists"),{status:"exists",matchId:match});
  const fresh = rotations.find(row=>row.status==="created");
  assert.equal(fresh.status,"created");
  assert.notEqual(fresh.token,previous.token);
  assert.equal((await info(previous.token)).status,"revoked");
  assert.equal((await join(other,previous.token)).status,"revoked");
  assert.deepEqual(await capacity(),[2,5]);
  await claims(other.db,randomUUID());
  assert.equal((await join(other,fresh.token)).status,"identity");
  await claims(other.db,other.sid);
  assert.equal((await join(await account(root,"email"),fresh.token)).status,"identity");
  for (const [i,bad] of [false,"old",null,false].entries()) {
    assert.equal((await join(other,fresh.token,consent.with(i,bad))).status,"consent");
  }
  await assert.rejects(join(other,fresh.token,consent,["01000000002",30,"mid"]),/INVALID_PROFILE/);
  assert.deepEqual(await capacity(),[2,5]);
  assert.equal(await value(root,"exists(select from footlink_private.consent_receipts where user_id=$1)",other.id),false);
  await root.query("update footlink_private.launch_checks set safety=false where user_id=$1",[op.id]);
  assert.equal((await info(fresh.token)).status,"closed");
  assert.equal((await join(other,fresh.token)).status,"closed");
  assert.equal((await link(host,match)).status,"closed");
  await root.query("update footlink_private.launch_checks set safety=true where user_id=$1",[op.id]);
  await root.query("update footlink_private.members set suspended=true where user_id=$1",[host.id]);
  assert.deepEqual(await capacity(),[2,0]);
  assert.equal((await info(fresh.token)).status,"revoked");
  assert.equal((await join(other,fresh.token)).status,"revoked");
  await root.query("update footlink_private.members set suspended=false where user_id=$1",[host.id]);
  assert.equal((await info(fresh.token)).status,"revoked");
  console.log("PASS owner and live-session controls, three-day deadline, stale create, explicit rotation, consent rollback, global gate and permanent suspension revocation");

  await value(op.db,"public.beta_control('invite',null,null)");
  const batch = await value(op.db,"public.group_invite_control('create',92,1,null,null)");
  assert.deepEqual(await capacity(),[2,93]);
  assert.equal((await link(host,match,"create",6)).status,"full");
  const reserved = await issued(host,match);
  assert.equal(reserved.available,5);
  assert.deepEqual(await capacity(),[2,98]);
  assert.equal((await rotate(host,match,6,reserved.revision)).status,"full");
  assert.equal((await info(reserved.token)).status,"open");
  assert.deepEqual(await capacity(),[2,98]);
  assert.equal((await link(op,game)).status,"full");
  await assert.rejects(value(op.db,"public.beta_control('invite',null,null)"),/CAPACITY/);
  const players=await Promise.all(Array.from({length:20},(_,i)=>account(root,i%2 ? "google" : "kakao")));
  const results=await Promise.all(players.map(player=>join(player,reserved.token)));
  const winners=players.filter((_,i)=>results[i].status==="joined");
  assert.equal(winners.length,5);
  assert.equal(results.filter(row=>row.status==="full").length,15);
  assert.deepEqual(await capacity(),[7,93]);
  assert.deepEqual(await info(reserved.token),{status:"full",matchId:match});
  const [player,another] = winners;
  for (const winner of winners) {
    assert.deepEqual(await join(winner,reserved.token,consent,["재시도",40,"high"]),{status:"member",matchId:match});
    assert.equal(await value(winner.db,"(select nickname from public.profiles)"),profile[0]);
  }
  assert.equal(await value(root,`(select count(distinct i.consumed_by)::int from footlink_private.invites i
    join public.profiles p on p.auth_user_id=i.consumed_by
    join footlink_private.consent_receipts c on c.user_id=i.consumed_by and c.adult and c.collection and c.sharing
    where i.group_id=$1)`,await groupId(reserved.token)),5);
  assert.equal(await value(root,"(select count(*)::int from public.match_requests where match_id=$1)",match),0);
  assert.equal(await value(root,"(select remaining_slots from public.matches where id=$1)",match),1);
  assert.deepEqual(await capacity(),[7,93]);
  assert.equal((await status(host,match)).status,"full");
  await value(op.db,"public.group_invite_control('revoke',null,null,null,$1)",batch.links[0].id);
  assert.deepEqual(await capacity(),[7,1]);
  console.log("PASS five of twenty concurrent signups, shared physical budget, failed rotation preservation, retries and no automatic application");

  const later = await issued(host,match,2);
  assert.deepEqual(await join(player,later.token),{status:"member",matchId:match});
  assert.deepEqual(await capacity(),[7,3]);
  const request = await value(player.db,"public.apply_to_match($1,1)",match);
  assert.equal(await value(player.db,"public.apply_to_match($1,1)",match),request);
  const contacts = user => value(user.db,"public.beta_contacts(array[$1]::uuid[])",request);
  assert.deepEqual(await contacts(player),{});
  await assert.rejects(value(another.db,"public.confirm_match_request($1)",request),/HOST_FORBIDDEN/);
  await value(host.db,"public.confirm_match_request($1)",request);
  assert.deepEqual(await contacts(player),{[request]:listing.contact_link});
  for (const actor of [another,host,other,op]) assert.deepEqual(await contacts(actor),{});
  assert.deepEqual(await capacity(),[7,1]);
  assert.equal((await info(later.token)).status,"revoked");
  assert.equal((await link(host,match)).status,"unavailable");
  await assert.rejects(value(another.db,"public.apply_to_match($1,1)",match),/MATCH_NOT_OPEN/);
  await pause();
  assert.deepEqual(await capacity(),[7,0]);
  await direct();
  console.log("PASS separate application and host confirmation, only the confirmed player sees contact, filled listing releases unused invitations");

  await resetRate(host);
  const extra=await publish(host,"두 번째 경기",{total_slots:6});
  const nearby=await publish(host,"세 번째 경기");
  const third=await publish(host,"네 번째 경기");
  for (const g of [extra,nearby,third]) await review(op,g);
  const initial=await issued(host,extra,10);
  const second=await issued(host,nearby,2);
  assert.equal((await link(host,third)).status,"limit");
  assert.deepEqual(await capacity(),[7,12]);
  let last=initial;
  for (const seats of [1,2,3]) {
    const next=await rotate(host,extra,seats,last.revision);
    assert.equal(next.status,"created");
    assert.notEqual(next.revision,last.revision);
    assert.equal((await info(last.token)).status,"revoked");
    assert.deepEqual(await capacity(),[7,seats+2]);
    last=next;
  }
  await assert.rejects(rotate(host,extra,4,last.revision),/RATE_LIMIT_HOUR/);
  assert.equal((await info(last.token)).status,"open");
  assert.equal((await info(second.token)).status,"open");
  assert.deepEqual(await capacity(),[7,5]);
  assert.equal((await revoke(op,extra)).status,"revoked");
  assert.equal((await info(last.token)).status,"revoked");
  assert.deepEqual(await capacity(),[7,2]);
  assert.equal((await rotate(host,extra,5,last.revision)).status,"inactive");
  await resetRate(host);
  const edited=await issued(host,extra,3);
  await value(host.db,"public.edit_listing($1,1,$2)",extra,{ ...listing,title:"수정한 경기",total_slots:6 });
  assert.equal((await info(edited.token)).status,"revoked");
  assert.deepEqual(await capacity(),[7,2]);
  assert.equal((await link(host,extra)).status,"unverified");
  await review(op,extra,true,2);
  const held=await issued(host,extra);
  await root.query("insert into footlink_private.holds(match_id) values($1)",[extra]);
  assert.deepEqual(await capacity(),[7,2]);
  await root.query("delete from footlink_private.holds where match_id=$1",[extra]);
  assert.equal((await info(held.token)).status,"revoked");
  assert.equal((await info(second.token)).status,"open");
  const withdrawn=await issued(host,extra);
  await review(op,extra,false,2);
  assert.deepEqual(await capacity(),[7,2]);
  await review(op,extra,true,2);
  assert.equal((await info(withdrawn.token)).status,"revoked");
  await value(host.db,"public.cancel_entire_match($1)",nearby);
  assert.equal((await info(second.token)).status,"revoked");
  assert.deepEqual(await capacity(),[7,0]);
  console.log("PASS maximum two live listings, five successful issues per hour, isolated operator revocation, editing, hold, venue withdrawal and cancellation");

  const expired=await issued(host,extra);
  const expiredId=await groupId(expired.token);
  await root.query("update footlink_private.group_links set created_at=now()-interval '4 days',expires_at=now()-interval '1 hour' where id=$1",[expiredId]);
  await root.query("update footlink_private.invites set expires_at=now()-interval '1 hour' where group_id=$1",[expiredId]);
  assert.equal((await info(expired.token)).status,"expired");
  assert.equal((await join(other,expired.token)).status,"expired");
  assert.deepEqual(await capacity(),[7,0]);
  const beforePause=await issued(host,extra);
  await pause();
  assert.equal((await info(beforePause.token)).status,"revoked");
  assert.deepEqual(await capacity(),[7,0]);
  assert.equal((await link(host,extra)).status,"closed");
  await direct();
  assert.equal((await info(beforePause.token)).status,"revoked");
  await resetRate(host);
  const beforeClose=await issued(host,extra);
  await value(host.db,"public.cancel_host_match($1)",extra);
  assert.equal((await info(beforeClose.token)).status,"revoked");
  assert.deepEqual(await capacity(),[7,0]);
  assert.equal((await link(host,extra)).status,"unavailable");
  const removed=await issued(host,third);
  await root.query("delete from public.matches where id=$1",[third]);
  assert.equal((await info(removed.token)).status,"revoked");
  assert.deepEqual(await capacity(),[7,0]);
  assert.equal(await value(root,"(select count(*)::int from footlink_private.host_game_joins)"),0);
  assert.equal((await value(op.db,"public.launch_readiness()")).automatic.metrics,true);
  console.log("PASS expiry, pause and restart, closure and deletion release all unused seats without removing members");
} finally {
  await Promise.all(clients.map(db=>db.end()));
}
