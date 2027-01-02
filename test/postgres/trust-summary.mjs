// Real RPCs with synthetic accounts and compressed historical time, disposable cluster only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixtures from "./fixtures.cjs";

const { open, member, clients, listing } = fixtures;
const value = async (db, sql, ...args) => (await db.query("select "+sql+" as result",args)).rows[0].result;
const share = (db,enabled=null) => value(db,"public.trust_sharing($1)",enabled);
const read = (db,game,request=null) => value(db,"public.trust_summary($1,$2)",game,request);
const denied = action => assert.rejects(action,{code:"42501"});

try {
  const root = await open();
  async function account(name) {
    const { db, uid } = await member(root,name);
    const sid = randomUUID();
    await root.query("insert into auth.sessions values($1,$2,null)",[sid,uid]);
    await value(db,"set_config('request.jwt.claims',$1,false)",JSON.stringify({session_id:sid}));
    return {db,uid,sid,profile:await value(db,"(select id from public.profiles where auth_user_id=auth.uid())")};
  }
  const host=await account("격리총무"), player=await account("격리선수"), other=await account("별도선수");
  const op=await account("별도운영자");
  await root.query("insert into footlink_private.operators values($1)",[op.uid]);
  let sequence=0;
  const publish = () => value(host.db,"public.beta_publish($1)",{...listing,title:"격리경기"+(++sequence)});
  const apply = (game,db=player.db) => value(db,"public.apply_to_match($1,1)",game);
  const confirm = (request) => value(host.db,"public.confirm_match_request($1)",request);
  const record = async (request,outcome) => {
    const version = await value(root,"(select version from footlink_private.attendance where request_id=$1)",request);
    return value(host.db,"public.beta_record_attendance($1,$2,null,$3)",request,outcome,version);
  };
  const game = await publish();
  const request = await apply(game);
  const applicant = () => read(host.db,game,request);
  const organizer = () => read(player.db,game);
  const dispute = id => value(player.db,"public.dispute_attendance($1,'실제 참석 정정')",id);
  const moderate = (id,action) => value(op.db,"public.beta_moderate($1,$2,'격리 검토 완료')",id,action);
  for (const role of ["anon","service_role"]) {
    const db = await open();
    await db.query("set role "+role);
    await denied(read(db,game));
    await denied(share(db,true));
    await denied(value(db,"footlink_private.trust_summary($1,$2)",game,request));
    await denied(value(db,"footlink_private.trust_sharing(true)"));
    await denied(db.query("select * from footlink_private.trust_opt_ins"));
  }
  await denied(host.db.query("select * from footlink_private.trust_opt_ins"));
  await denied(host.db.query("insert into footlink_private.trust_opt_ins(user_id) values($1)",[player.uid]));
  assert.equal(await share(host.db),false);
  assert.equal(await share(player.db),false);
  assert.equal(await applicant(),null);
  assert.equal(await organizer(),null);

  // Generate genuine confirmations, attendance and cancellations through the app.
  // Only the passage of time is simulated. Preserve each action's actor and type.
  async function age(match,days) {
    await root.query("update public.matches set start_at=now()-$2*interval '1 day' where id=$1",[match,days]);
    await root.query(`update footlink_private.audit a set at=g.start_at + case
      when a.action='attendance' then interval '2 hours'
      when a.action='request_expired' then interval '-1 hour' else interval '-2 hours' end
      from public.matches g where g.id=$1 and (a.subject=g.id or a.subject in
        (select id from public.match_requests where match_id=g.id))`,[match]);
  }
  async function past(outcome,days=6,second=false) {
    const match=await publish();
    const id=await apply(match);
    await confirm(id);
    const extra=second ? await apply(match,other.db) : null;
    if (extra) await confirm(extra);
    if (outcome==="cancelled") await value(host.db,"public.cancel_entire_match($1)",match);
    await age(match,6);
    if (outcome && outcome!=="cancelled") await record(id,outcome);
    if (extra) await record(extra,"attended");
    await age(match,days);
    return {match,id};
  }
  const first=await past("attended",5,true);
  for (let i=0;i<3;i++) await past("attended",6+i);
  assert.equal(await share(host.db,true),true);
  assert.equal(await share(player.db,true),true);
  assert.equal(await applicant(),null);
  assert.equal(await organizer(),null); // two attendees still count as one hosted game
  const missed=await past("no_show",72);
  const sample={completed:4,rate:20};
  assert.deepEqual(await applicant(),sample);
  assert.equal(await organizer(),null); // no-show only is not a played game
  const cancelled=await past("cancelled",9);
  assert.deepEqual(await organizer(),sample);
  assert.deepEqual(await applicant(),sample);
  assert.equal(await share(host.db,false),false);
  assert.equal(await organizer(),null);
  assert.deepEqual(await applicant(),sample);
  assert.equal(await share(host.db,true),true);
  assert.equal(await share(player.db,false),false);
  assert.equal(await applicant(),null);
  assert.deepEqual(await organizer(),sample);
  assert.equal(await share(player.db,true),true);
  console.log("PASS optional sharing, private RPCs, five distinct games per role, separate player no-show and whole-match host cancellation");

  assert.deepEqual(await read(other.db,game),sample); // eligible before applying
  assert.equal(await read(host.db,game),null);
  for (const account of [player,op,other]) assert.equal(await read(account.db,game,request),null);
  assert.equal(await read(host.db,game,first.id),null);
  assert.equal(await read(host.db,first.match,request),null);
  assert.equal(await read(other.db,first.match),null);
  await root.query("update auth.sessions set not_after=now() where id=$1",[host.sid]);
  await assert.rejects(share(host.db,false),/LOGIN_REQUIRED/);
  assert.equal(await applicant(),null);
  await root.query("update auth.sessions set not_after=null where id=$1",[host.sid]);
  await root.query("update footlink_private.members set suspended=true where user_id=$1",[player.uid]);
  assert.equal(await organizer(),null);
  assert.equal(await applicant(),null);
  await assert.rejects(share(player.db,true),/MEMBER_REQUIRED/);
  assert.equal(await share(player.db,false),false);
  await root.query("update footlink_private.members set suspended=false where user_id=$1",[player.uid]);
  await share(player.db,true);
  const block = flag => value(player.db,"public.beta_block($1,$2,$3)",game,host.profile,flag);
  await block(true);
  assert.equal(await organizer(),null);
  assert.equal(await applicant(),null);
  await block(false);
  const report = await value(player.db,"public.beta_case('privacy',$1,$2,'격리 관계 검토')",game,host.profile);
  assert.equal(await organizer(),null);
  assert.equal(await applicant(),null);
  await moderate(report,"resolve");
  assert.deepEqual(await organizer(),sample);
  await root.query("insert into footlink_private.holds(match_id) values($1)",[game]);
  assert.equal(await applicant(),null);
  assert.equal(await organizer(),null);
  await root.query("delete from footlink_private.holds where match_id=$1",[game]);
  assert.deepEqual(await applicant(),sample);
  console.log("PASS verified sessions, actual host-only applicant review, separate games, blocks, reports and holds gate disclosure");

  const old = await past("attended",91);
  const recent = await past("attended",1); // end of game plus grace has not elapsed
  await past(null); // missing attendance
  const empty=await publish();
  await value(host.db,"public.cancel_entire_match($1)",empty);
  await age(empty,8);
  await assert.rejects(dispute(old.id),/NOT_REQUESTER_OR_NOT_DUE/);
  assert.deepEqual(await applicant(),sample);
  assert.deepEqual(await organizer(),sample);
  await age(recent.match,5);
  await record(recent.id,"no_show"); // a changed record also receives a full grace period
  assert.deepEqual(await applicant(),sample);
  assert.deepEqual(await organizer(),sample);
  await root.query("update public.match_requests set cancellation_requested_at=now()-interval '8 days' where id=$1",[first.id]);
  assert.equal(await applicant(),null);
  await root.query("update public.match_requests set cancellation_requested_at=null where id=$1",[first.id]);
  await root.query("update footlink_private.attendance set refunded=false,refund_not_required=false where request_id=$1",[missed.id]);
  assert.equal(await applicant(),null);
  await root.query("update footlink_private.attendance set refunded=null,refund_not_required=true where request_id=$1",[missed.id]);
  assert.deepEqual(await applicant(),sample);
  await root.query("insert into footlink_private.holds(match_id) values($1)",[cancelled.match]);
  assert.equal(await organizer(),null);
  await root.query("delete from footlink_private.holds where match_id=$1",[cancelled.match]);
  console.log("PASS no early, stale, unrecorded, unresolved, held or empty observations");

  assert.ok((await value(player.db,"public.my_attendance()")).some(x=>x.request_id===missed.id));
  await assert.rejects(record(missed.id,"attended"),/NOT_HOST_OR_NOT_DUE/);
  await assert.rejects(value(other.db,"public.dispute_attendance($1,'잘못된 대상')",missed.id),/NOT_REQUESTER_OR_NOT_DUE/);
  const correction = await dispute(missed.id);
  assert.equal(await applicant(),null);
  const item=(await value(host.db,"public.beta_attendance_list()")).find(x=>x.request_id===missed.id);
  assert.ok(item.disputed && item.can_edit_attendance);
  assert.equal(await record(missed.id,"attended"),true);
  await age(missed.match,72);
  assert.equal(await applicant(),null);
  await moderate(correction,"resolve");
  assert.deepEqual(await applicant(),{completed:5,rate:0});
  assert.deepEqual(await organizer(),{completed:5,rate:17});
  await assert.rejects(record(missed.id,"no_show"),/NOT_HOST_OR_NOT_DUE/);
  await confirm(request);
  assert.equal(await applicant(),null);
  console.log("PASS day-72 self correction, independent resolution, automatic recomputation and ended review access");
} finally {
  await Promise.all(clients.map(db=>db.end()));
}
