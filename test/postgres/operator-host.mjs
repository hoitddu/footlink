// Disposable loopback cluster only. No provider sign-in or production data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, clients, listing, member } = fixtures;
const value = async (db, expr, ...args) => (await db.query("select "+expr+" as result",args)).rows[0].result;
const consent = [true,"2027-01-01.v2",true,true];
const profile = ["  겸임 총무  ",30,"mid"];
const signup = (db,flags=consent,fields=profile) =>
  value(db,"public.operator_host_signup($1,$2,$3,$4,$5,$6,$7)",...flags,...fields);
const dashboard = db => value(db,"public.beta_dashboard()");
const canSelfReview = db => value(db,"public.solo_venue_review_available()");
const review = (db,id,verified=true,version=1) =>
  value(db,"public.review_venue($1,$2,$3)",id,version,verified);
const venue = (db,id) => value(db,"(select jsonb_build_array(venue_verified,venue_self_verified) from public.matches where id=$1)",id);
const invite = (db,id) => value(db,"public.match_invite_link('create',$1)",id);
const blocked = (action,message) => assert.rejects(action,{code:"P0001",message});
async function asUser(uid,sid) {
  const db = await open();
  await db.query("set role authenticated");
  await value(db,"set_config('request.jwt.claim.sub',$1,false)",uid);
  await value(db,"set_config('request.jwt.claims',$1,false)",JSON.stringify({session_id:sid}));
  return db;
}
async function account(root,operator=true) {
  const uid = randomUUID(), sid = randomUUID();
  await root.query("insert into auth.users values($1,$2,now(),false)",[uid,uid+"@example.invalid"]);
  await root.query("insert into auth.sessions values($1,$2,null)",[sid,uid]);
  await root.query("insert into auth.identities values($1,'kakao')",[uid]);
  if (operator) await root.query("insert into footlink_private.operators values($1)",[uid]);
  return {uid,sid,db:await asUser(uid,sid)};
}

try {
  const root = await open();
  const op = await account(root), stranger = await account(root,false);
  const untouched = () => value(root,`jsonb_build_array(
    (select count(*) from footlink_private.members),(select count(*) from public.profiles),
    (select count(*) from footlink_private.consent_receipts),
    (select count(*) from footlink_private.invites),(select count(*) from footlink_private.group_links),
    (select recruiting from footlink_private.control))`);
  for (const role of ["anon","service_role"]) {
    const db = await open();
    await db.query("set role "+role);
    await assert.rejects(signup(db),{code:"42501"});
    await assert.rejects(canSelfReview(db),{code:"42501"});
    await assert.rejects(review(db,randomUUID()),{code:"42501"});
    await assert.rejects(value(db,"footlink_private.operator_host_signup($1,$2,$3,$4,$5,$6,$7)",
      ...consent,...profile),{code:"42501"});
  }
  assert.deepEqual(await signup(stranger.db),{status:"forbidden"});
  await root.query("update auth.sessions set not_after=now() where id=$1",[op.sid]);
  assert.deepEqual(await signup(op.db),{status:"identity"});
  await root.query("update auth.sessions set not_after=null where id=$1",[op.sid]);
  await root.query("update auth.identities set provider='email' where user_id=$1",[op.uid]);
  assert.deepEqual(await signup(op.db),{status:"identity"});
  await root.query("update auth.identities set provider='kakao' where user_id=$1",[op.uid]);
  for (const [i,denial] of [false,"old",false,null].entries()) {
    assert.deepEqual(await signup(op.db,consent.with(i,denial)),{status:"consent"});
  }
  for (const [i,bad] of [[0," "],[0,"010-0000-0001"],[0,"https://example.invalid"],[1,18],[2,"other"]]) {
    await blocked(signup(op.db,consent,profile.with(i,bad)),"INVALID_PROFILE");
  }
  await root.query(`create function public.fail_test_profile() returns trigger language plpgsql as $$
    begin raise exception 'PROFILE_ROLLBACK'; end $$;
    create trigger fail_test_profile before insert on public.profiles
      for each row execute function public.fail_test_profile()`);
  await blocked(signup(op.db),"PROFILE_ROLLBACK");
  await root.query("drop trigger fail_test_profile on public.profiles; drop function public.fail_test_profile()");
  assert.deepEqual(await untouched(),[0,0,0,0,0,false]);
  const otherSession = await asUser(op.uid,op.sid);
  assert.deepEqual((await Promise.all([signup(op.db),signup(otherSession)])).map(r=>r.status).sort(),["joined","member"]);
  assert.deepEqual(await untouched(),[1,1,1,0,0,false]);
  assert.deepEqual(await signup(op.db,consent,["수정 금지",40,"low"]),{status:"member"});
  const hostProfile = (await root.query("select id,nickname from public.profiles where auth_user_id=$1",[op.uid])).rows[0];
  assert.equal(hostProfile.nickname,"겸임 총무");
  const status = await value(op.db,"public.beta_status()");
  assert.ok(status.enrolled && status.operator && !status.suspended);
  assert.equal(await value(root,`(select count(*)::int from footlink_private.audit
    where actor=$1 and action='operator_host_signup')`,op.uid),1);
  assert.deepEqual(await untouched(),[1,1,1,0,0,false]);
  console.log("PASS operator-only opt-in, live identity, adult consent, atomic rollback, idempotent retries and closed invites");

  const match = await value(op.db,"public.beta_publish($1)",{...listing,venue_self_verified:true});
  const guest = await open();
  await guest.query("set role anon");
  assert.deepEqual(await venue(guest,match),[false,false]);
  assert.equal(await canSelfReview(stranger.db),false);
  await blocked(review(stranger.db,match),"OPERATOR_REQUIRED");
  await assert.rejects(op.db.query("update public.matches set venue_self_verified=true where id=$1",[match]),{code:"42501"});
  await root.query("update auth.sessions set not_after=now() where id=$1",[op.sid]);
  assert.equal(await canSelfReview(op.db),false);
  await blocked(review(op.db,match),"REVIEW_UNAVAILABLE");
  await root.query("update auth.sessions set not_after=null where id=$1",[op.sid]);
  await root.query("update footlink_private.members set consent_version='2027-01-01' where user_id=$1",[op.uid]);
  await blocked(review(op.db,match),"REVIEW_UNAVAILABLE");
  await root.query("update footlink_private.members set consent_version=$1 where user_id=$2",[consent[1],op.uid]);
  assert.equal(await canSelfReview(op.db),true);
  await blocked(review(op.db,match,true,2),"REVIEW_UNAVAILABLE");
  await root.query("insert into footlink_private.holds(match_id) values($1)",[match]);
  await blocked(review(op.db,match),"REVIEW_UNAVAILABLE");
  await root.query("delete from footlink_private.holds where match_id=$1",[match]);
  const decisions = await Promise.allSettled([review(op.db,match), review(otherSession,match)]);
  assert.deepEqual(decisions.filter(row=>row.status==="fulfilled").map(row=>row.value),[true]);
  assert.deepEqual(decisions.filter(row=>row.status==="rejected").map(row=>row.reason.message),["REVIEW_UNAVAILABLE"]);
  assert.deepEqual(await venue(guest,match),[true,true]);
  assert.equal((await invite(op.db,match)).status,"closed");
  assert.deepEqual(await untouched(),[1,1,1,0,0,false]);
  assert.equal(await review(op.db,match,false),true);
  assert.deepEqual(await venue(guest,match),[false,false]);
  assert.deepEqual(await value(root,`(select jsonb_agg(action order by id) from footlink_private.audit
    where actor=$1 and subject=$2 and action in ('verify_own_venue','unverify_own_venue'))`,op.uid,match),
    ["verify_own_venue","unverify_own_venue"]);
  console.log("PASS solo operator review, live session and consent, hold and stale-version denial, concurrent review, public marker and audit without opening signup");
  await blocked(value(op.db,"public.apply_to_match($1,1)",match),"OWN_MATCH_REQUEST_FORBIDDEN");
  assert.equal(await value(op.db,"public.save_launch_checks(true,true,true,true)"),true);
  assert.equal(await value(op.db,"public.direct_open('격리 확인')"),true);
  const create = count => value(op.db,"public.group_invite_control('create',$1,1,null,null)",count);
  await blocked(create(100),"CAPACITY");
  const batch = await create(99);
  const reviewer = await account(root);
  assert.equal(await canSelfReview(op.db),false);
  await blocked(review(op.db,match),"REVIEW_UNAVAILABLE");
  // Two active accounts sharing a mailbox are still two distinct operators.
  await root.query("update auth.users set email=$1 where id=$2",[op.uid+"@example.invalid",reviewer.uid]);
  assert.equal(await value(root,"footlink_private.staff_count()"),1);
  assert.equal(await canSelfReview(op.db),false);
  await blocked(review(op.db,match),"REVIEW_UNAVAILABLE");
  await root.query("update auth.users set email=$1 where id=$2",[reviewer.uid+"@example.invalid",reviewer.uid]);
  assert.deepEqual(await signup(reviewer.db),{status:"capacity"});
  assert.equal((await value(reviewer.db,"public.group_signup($1,$2,$3,$4,$5,$6,$7,$8)",batch.token,...consent,...profile)).status,"forbidden");
  assert.deepEqual(await untouched(),[1,1,1,99,1,true]);
  await value(op.db,"public.beta_control('pause',null,null)");
  const single = async () => value(op.db,"public.beta_control('invite',null,null)");
  await value(op.db,"public.direct_open('재확인')");
  const code = await single();
  assert.equal(await value(reviewer.db,"public.beta_enroll($1,$2,$3,$4,$5)",code,...consent),false);
  await value(op.db,"public.beta_control('pause',null,null)");
  assert.equal(await value(reviewer.db,"public.review_venue($1,1,true)",match),true);
  assert.deepEqual(await venue(guest,match),[true,false]);
  await blocked(review(op.db,match,false),"REVIEW_UNAVAILABLE");
  assert.equal(await value(root,"exists(select from footlink_private.pilot_games where id=$1)",match),false);
  console.log("PASS operator can host before launch, no self-apply or multi-operator self-verification, 99 reservable seats, no invite bypass");

  const player = await member(root,"신청자");
  const request = await value(player.db,"public.apply_to_match($1,1)",match);
  const contacts = db => value(db,"public.beta_contacts(array[$1]::uuid[])",request);
  assert.deepEqual(await contacts(player.db),{});
  await value(op.db,"public.confirm_match_request($1)",request);
  assert.deepEqual(await contacts(player.db),{[request]:listing.contact_link});
  assert.deepEqual(await contacts(reviewer.db),{});
  assert.deepEqual(await contacts(op.db),{});
  const note = "독립 담당자 검토용 비공개 내용";
  const ticket = await value(player.db,"public.beta_case('safety',$1,$2,$3)",match,hostProfile.id,note);
  assert.deepEqual(await contacts(player.db),{});
  const ownerView = await dashboard(op.db);
  assert.equal(ownerView.open_critical,1);
  assert.equal(ownerView.independent_review_count,1);
  assert.equal(ownerView.held_games,1);
  assert.equal(ownerView.safeguards_ok,true);
  assert.equal((await dashboard(reviewer.db)).independent_review_count,0);
  assert.equal(ownerView.cases.length,0);
  assert.ok(!JSON.stringify(ownerView).includes(note));
  assert.equal((await dashboard(reviewer.db)).cases[0].note,note);
  const moderate = (db,id,action) => value(db,"public.beta_moderate($1,$2,'검토 완료')",id,action);
  for (const action of ["hold","resolve","release","restore"]) {
    await blocked(moderate(op.db,ticket,action),"INVALID_CASE");
  }
  await assert.rejects(value(op.db,"footlink_private.moderate_before_operator_host($1,'resolve','우회 시도')",ticket),{code:"42501"});
  await assert.rejects(value(op.db,"footlink_private.dashboard_before_operator_host()"),{code:"42501"});
  await moderate(reviewer.db,ticket,"resolve");
  await moderate(reviewer.db,ticket,"release");
  assert.deepEqual(await contacts(player.db),{[request]:listing.contact_link});
  const mine = await value(op.db,"public.beta_case('access',null,null,'내 정보 확인')");
  await blocked(moderate(op.db,mine,"resolve"),"INVALID_CASE");
  await moderate(reviewer.db,mine,"resolve");
  console.log("PASS independent moderation, restricted report notes and protected contact disclosure");

  const otherMatch = await value(player.db,"public.beta_publish($1)",{...listing,title:"다른 총무 경기"});
  const otherRequest = await value(op.db,"public.apply_to_match($1,1)",otherMatch);
  await value(player.db,"public.confirm_match_request($1)",otherRequest);
  await value(op.db,"public.request_match_cancellation($1)",otherRequest);
  assert.equal((await dashboard(op.db)).cancellations.length,0);
  assert.equal((await dashboard(reviewer.db)).cancellations[0].id,otherRequest);
  await blocked(value(op.db,"public.cancel_match_request_confirmation($1)",otherRequest),"HOST_FORBIDDEN");
  await blocked(value(op.db,"public.beta_resolve_refund($1,'refunded',1)",otherRequest),"NOT_HOST_OR_NOT_DUE");
  await value(player.db,"public.cancel_match_request_confirmation($1)",otherRequest);

  // Back to one active operator. Check launch, real group_signup and the
  // shared reservation ledger without bypassing membership or applying to play.
  await root.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1",[reviewer.uid]);
  assert.equal(await canSelfReview(op.db),true);
  const ownListing = {...listing,title:"단독 운영자 구장"};
  const own = await value(op.db,"public.beta_publish($1)",ownListing);
  const capacity = () => value(root,"jsonb_build_array(footlink_private.active_members(),footlink_private.reserved_invites())");
  const info = token => value(guest,"public.group_invite_info($1)",token);
  await value(op.db,"public.save_launch_checks(true,true,true,true)");
  await value(op.db,"public.direct_open('단독 운영 검증')");
  assert.deepEqual(await capacity(),[2,0]);
  assert.equal((await invite(op.db,own)).status,"unverified");
  assert.equal(await review(op.db,own),true);
  const first = await invite(op.db,own);
  assert.equal(first.status,"created");
  assert.equal(first.capacity,5);
  assert.equal((await info(first.token)).status,"open");
  assert.deepEqual(await capacity(),[2,5]);
  const join = () => value(stranger.db,"public.group_signup($1,$2,$3,$4,$5,$6,$7,$8)",first.token,...consent,"신규 선수",30,"low");
  assert.deepEqual(await join(),{status:"joined",matchId:own});
  assert.deepEqual(await join(),{status:"member",matchId:own});
  assert.deepEqual(await capacity(),[3,4]);
  assert.equal(await value(root,"exists(select from public.match_requests where match_id=$1)",own),false);
  assert.equal(await review(op.db,own,false),true);
  assert.deepEqual(await venue(guest,own),[false,false]);
  assert.equal((await info(first.token)).status,"revoked");
  assert.deepEqual(await capacity(),[3,0]);
  assert.equal(await review(op.db,own),true);
  const next = await invite(op.db,own);
  assert.equal(next.status,"created");
  assert.deepEqual(await capacity(),[3,5]);
  assert.equal(await value(op.db,"public.edit_listing($1,1,$2)",own,{...ownListing,fee:8000,venue_self_verified:true}),own);
  assert.deepEqual(await venue(guest,own),[false,false]);
  assert.equal((await info(next.token)).status,"revoked");
  assert.deepEqual(await capacity(),[3,0]);
  await blocked(review(op.db,own),"REVIEW_UNAVAILABLE");
  assert.equal((await invite(op.db,own)).status,"unverified");
  console.log("PASS solo operator invitation signup, no extra member or application, unused reservations returned on reversal and edit");
  await root.query("update footlink_private.members set suspended=true where user_id=$1",[op.uid]);
  assert.equal(await canSelfReview(op.db),false);
  await blocked(review(op.db,own,true,2),"OPERATOR_REQUIRED");
  assert.deepEqual(await signup(op.db),{status:"forbidden"});
  await blocked(value(op.db,"public.beta_publish($1)",listing),"INVITE_REQUIRED");
  await blocked(dashboard(op.db),"OPERATOR_REQUIRED");
  console.log("PASS operator cannot approve own cancellation or refund and cannot bypass suspension");
} finally {
  await Promise.all(clients.map(db=>db.end()));
}
