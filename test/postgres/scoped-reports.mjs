// Isolated loopback cluster. No real reports, players, invitations or game changes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, clients, member, listing } = fixtures;
const value = async (db, sql, ...args) => (await db.query("select "+sql+" as result",args)).rows[0].result;
const denied = (call,message) => assert.rejects(call,{code:"P0001",message});
const report = (actor,match,target,kind="safety",note="독립 담당자 검토 요청") =>
  value(actor.db,"public.beta_case($1,$2,$3,$4)",kind,match,target.id,note);
const moderate = (actor,ticket,decision) =>
  value(actor.db,"public.beta_moderate($1,$2,'독립 검토 결과')",ticket,decision);
const publish = (user,title) => value(user.db,"public.beta_publish($1)",{...listing,title});
const apply = (user,game) => value(user.db,"public.apply_to_match($1,1)",game);
const confirm = (user,request) => value(user.db,"public.confirm_match_request($1)",request);
const dashboard = user => value(user.db,"public.beta_dashboard()");
const requestContact = (user,request) => value(user.db,"public.beta_contacts(array[$1]::uuid[])",request);
const visible = (db,game) => value(db,"exists(select from public.matches where id=$1)",game);
async function person(root,name) {
  const user = await member(root,name);
  const sid = randomUUID();
  await root.query("insert into auth.sessions values($1,$2,null)",[sid,user.uid]);
  await root.query("insert into auth.identities values($1,'kakao')",[user.uid]);
  await value(user.db,"set_config('request.jwt.claims',$1,false)",JSON.stringify({session_id:sid}));
  user.id = await value(root,"(select id from public.profiles where auth_user_id=$1)",user.uid);
  return user;
}

try {
  const root = await open(), guest = await open();
  await guest.query("set role anon");
  const op = await person(root,"단독 운영 총무"), host = await person(root,"두번째 총무");
  const player = await person(root,"신청 선수"), reader = await person(root,"둘러본 선수");
  const outside = await person(root,"다른 선수");
  const assign = actor => root.query("insert into footlink_private.operators(user_id) values($1)",[actor.uid]);
  await assign(op);
  const game = await publish(host,"검토 경기"), other = await publish(host,"별도 경기");
  const solo = await publish(op,"운영자 모집");
  for (const g of [game,other]) await value(op.db,"public.review_venue($1,1,true)",g);
  await value(op.db,"public.save_launch_checks(true,true,true,true)");
  const launch = () => value(op.db,"public.direct_open('격리 검토')");
  const pause = () => value(op.db,"public.beta_control('pause',null,null)");
  const ready = () => value(op.db,"public.launch_readiness()");
  const create = match => value(op.db,"public.group_invite_control('create',2,1,$1,null)",match);
  const preview = async link => (await value(guest,"public.group_invite_info($1)",link.token)).status;
  const held = g => value(root,"(select on_hold from public.matches where id=$1)",g);
  const control = () => value(root,"(select to_jsonb(c) from footlink_private.control c)");
  const available = () => value(guest,"public.beta_invites_open()");
  await launch();
  const before = await control();
  const general = await create(null), scoped = await create(game), elsewhere = await create(other);
  const individual = await value(op.db,"public.beta_control('invite',null,null)");
  // A legacy pilot code may coexist with the game even though a new direct
  // release issues general individual codes. Rehearse that historical row.
  await root.query(`insert into footlink_private.invites(token_hash,issued_by,pilot_match)
    values(sha256(convert_to('AAAABBBBCCCC0000','UTF8')),$1,$2)`,[op.uid,game]);
  assert.equal((await dashboard(op)).stats.reserved,8);
  await assert.rejects(value(guest,"public.beta_case('safety',$1,$2,'격리 신청')",game,host.id),{code:"42501"});
  await assert.rejects(value(reader.db,"footlink_private.report_safeguards_ok()"),{code:"42501"});
  await denied(report(reader,game,outside),"NO_RELATION");
  await denied(report(host,game,host),"NO_RELATION");
  await root.query("update footlink_private.members set suspended=true where user_id=$1",[reader.uid]);
  await denied(report(reader,game,host),"NO_RELATION");
  await root.query("update footlink_private.members set suspended=false where user_id=$1",[reader.uid]);
  const absence = await report(reader,game,host,"absence");
  assert.equal(await visible(reader.db,game),true);
  assert.equal((await dashboard(op)).open_critical,0);
  await moderate(op,absence,"resolve");
  const weak = await report(reader,game,host,"fraud");
  assert.equal(await visible(reader.db,game),false);
  assert.equal(await visible(reader.db,other),true);
  assert.equal(await visible(guest,game),true);
  assert.equal(await held(game),false);
  await denied(apply(reader,game),"NOT_ELIGIBLE");
  const pending = await apply(outside,game);
  const notConfirmed = await report(outside,game,host,"privacy");
  await denied(confirm(host,pending),"NOT_ELIGIBLE");
  assert.equal(await held(game),false);
  assert.equal((await dashboard(op)).open_critical,2);
  assert.deepEqual(await control(),before);
  assert.equal(await preview(scoped),"open");
  assert.equal((await dashboard(op)).stats.reserved,8);
  assert.equal((await ready()).automatic.incidents,true);
  await moderate(op,weak,"resolve");
  await moderate(op,notConfirmed,"resolve");
  await value(outside.db,"public.withdraw_match_request($1)",pending);
  assert.equal(await visible(reader.db,game),true);
  console.log("PASS public and pending reports protect the pair, not unrelated games, accounts, seats or invitations");

  const request = await apply(player,game);
  await confirm(host,request);
  assert.deepEqual(await requestContact(player,request),{[request]:listing.contact_link});
  const urgent = await report(player,game,host);
  assert.equal(await held(game),true);
  assert.equal(await visible(guest,game),false);
  assert.equal(await visible(guest,other),true);
  assert.deepEqual(await requestContact(player,request),{});
  await denied(apply(reader,game),"MATCH_ON_HOLD");
  assert.equal(await preview(scoped),"revoked");
  assert.equal(await preview(elsewhere),"open");
  assert.equal(await preview(general),"open");
  assert.equal((await dashboard(op)).stats.reserved,5);
  assert.equal(await value(root,"exists(select from footlink_private.invites where token_hash=sha256(convert_to($1,'UTF8')) and expires_at>now())",individual),true);
  assert.equal(await available(),true);
  assert.deepEqual(await control(),before);
  const pulse = await value(op.db,"public.launch_snapshot()");
  assert.deepEqual([pulse.critical,pulse.recruiting,pulse.open],[1,true,true]);
  await denied(moderate(op,urgent,"release"),"SAFETY_REVIEW_PENDING");
  await moderate(op,urgent,"resolve");
  assert.equal(await held(game),true);
  await moderate(op,urgent,"release");
  assert.equal(await held(game),false);
  assert.equal(await preview(scoped),"revoked");
  assert.deepEqual(await requestContact(player,request),{[request]:listing.contact_link});
  console.log("PASS confirmed incident holds one game and its unspent invitations, preserving all unrelated links");

  const mine = await apply(player,solo);
  await confirm(op,mine);
  const note = "비공개 신고 내용";
  const conflict = await report(player,solo,op,"harassment",note);
  const view = await dashboard(op);
  assert.deepEqual([view.open_critical,view.independent_review_count,view.held_games,view.safeguards_ok],[1,1,1,true]);
  assert.ok(!JSON.stringify(view).includes(note));
  assert.equal(await available(),true);
  for (const decision of ["resolve","release","restore","suspend"]) {
    await denied(moderate(op,conflict,decision),"INVALID_CASE");
  }
  await value(op.db,"public.cancel_entire_match($1)",solo);
  assert.equal(await held(solo),true);
  assert.equal((await dashboard(op)).open_critical,1);
  assert.deepEqual(await requestContact(player,mine),{});
  assert.equal(await preview(general),"open");
  assert.ok(await create(other));
  await pause();
  assert.equal(await available(),false);
  assert.equal(await preview(general),"revoked");
  assert.equal(await preview(elsewhere),"revoked");
  assert.equal((await dashboard(op)).stats.reserved,0);
  assert.equal((await ready()).automatic.incidents,true);
  await launch();
  assert.equal(await available(),true);
  assert.equal(await preview(general),"revoked");
  const live = await create(null);
  assert.equal(await preview(live),"open");
  assert.equal(await held(solo),true);
  await root.query("alter table public.match_requests disable trigger scope_request_protection");
  assert.equal((await ready()).automatic.incidents,false);
  assert.equal(await preview(live),"closed");
  await root.query("alter table public.match_requests enable trigger scope_request_protection");
  const independent = await person(root,"독립 검토자");
  await assign(independent);
  assert.equal((await dashboard(independent)).independent_review_count,0);
  await moderate(independent,conflict,"resolve");
  await moderate(independent,conflict,"release");
  assert.equal((await dashboard(op)).independent_review_count,0);
  assert.equal(await visible(guest,solo),false);
  assert.equal(await preview(live),"open");
  console.log("PASS solo operator cannot moderate reports on own game, may cancel safely, pause all manually and continue unrelated operations");
} finally {
  await Promise.all(clients.map(db => db.end()));
}
