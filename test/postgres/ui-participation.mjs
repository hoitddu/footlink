// Requires the immediately preceding connected-local build and disposable beta_lab.
// Authentication and the small PostgREST transport subset below are fixtures.
// Next actions, role grants, row policies, contact checks and mutations run for real.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import fixture from "./fixtures.cjs";
import { socialAccess, socialFixture, socialUser, withSocialFixture } from "../social-connected.mjs";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const appOrigin = "http://127.0.0.1:3100";
const apiOrigin = "http://127.0.0.1:15422";
const dir = cwd + ".next/static/chunks/";
assert.ok(readdirSync(dir,{recursive:true}).some(f => f.endsWith(".js") && readFileSync(dir+f,"utf8").includes(apiOrigin)),
  "Run node test/connected-local.mjs first with its loopback-only build");
const env = {
  ...process.env, NEXT_TELEMETRY_DISABLED:"1", NEXT_PUBLIC_APP_DATA_SOURCE:"supabase",
  NEXT_PUBLIC_SUPABASE_URL:apiOrigin,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"local-test-placeholder",
  FOOTLINK_OAUTH_ORIGIN:appOrigin, FOOTLINK_OAUTH_PROVIDERS:"kakao",
  NEXT_PUBLIC_FOOTLINK_AGGREGATES:"false", FOOTLINK_SUPPORT_EMAIL:"ops@example.invalid",
  FOOTLINK_PRIVACY_OWNER:"가상 운영 담당", FOOTLINK_PRIVACY_RETENTION:"개인정보 항목별 보관 및 파기 검토용 가상 문구",
  FOOTLINK_PRIVACY_PROCESSORS:"개인정보 수탁처 확인용 가상 문구", FOOTLINK_PRIVACY_TRANSFER:"국외 처리 확인용 가상 문구",
};
const sessions = new Map();
const failures = [];
let visitor;
const plain = process.env.FOOTLINK_PLAIN_SIGNUP === "1";
const createOnly = process.env.FOOTLINK_PLAIN_SIGNUP === "create";
const createReturn = "/signup?returnTo=%2Fcreate";
const signupCalls = { group_signup: 0, open_signup: 0 };
const read = async (db, sql, args=[]) => (await db.query(sql,args)).rows;
const scalar = async (db,sql,args=[]) => Object.values((await read(db,sql,args))[0])[0];
const rpc = {
  beta_profiles:["select public.beta_profiles($1)",["p_ids"]],
  beta_status:["select public.beta_status()",[]],
  beta_invites_open:["select public.beta_invites_open()",[]],
  beta_hidden_hosts:["select public.beta_hidden_hosts()",[]],
  group_invite_info:["select public.group_invite_info($1)",["p_token"]],
  group_signup:["select public.group_signup($1,$2,$3,$4,$5,$6,$7,$8)",
    ["p_token","p_adult","p_consent_version","p_consent","p_sharing","p_nickname","p_age","p_skill"]],
  open_signup_status:["select public.open_signup_status()",[]],
  open_signup:["select public.open_signup($1,$2,$3,$4,$5,$6,$7)",
    ["p_adult","p_consent_version","p_consent","p_sharing","p_nickname","p_age","p_skill"]],
  solo_venue_review_available:["select public.solo_venue_review_available()",[]],
  review_venue:["select public.review_venue($1,$2,$3)",["p_match_id","p_version","p_verified"]],
  match_invite_link:["select public.match_invite_link($1,$2,$3,$4)",["p_action","p_match","p_limit","p_revision"]],
  launch_signal:["select public.launch_signal($1)",["p_step"]],
  count_discovery:["select public.count_discovery($1)",["p_step"]],
  beta_alerts:["select public.beta_alerts($1)",["p_scope"]],
  beta_event:["select public.beta_event($1,$2,$3)",["p_event","p_match_id","p_reason"]],
  beta_inbox:["select public.beta_inbox()",[]],
  beta_contact_status:["select public.beta_contact_status($1)",["p_ids"]],
  close_expired_matches:["select public.close_expired_matches()",[]],
  apply_to_match_role:["select public.apply_to_match_role($1,$2,$3,$4,$5)",
    ["p_match_id","p_terms_version","p_request_role","p_requested_count","p_message"]],
  cancel_host_match:["select public.cancel_host_match($1)",["p_match_id"]],
  reopen_match:["select public.reopen_match($1)",["p_match_id"]],
  beta_publish:["select public.beta_publish($1)",["p_listing"]],
  edit_listing:["select public.edit_listing($1,$2,$3)",["p_match_id","p_version","p_listing"]],
  apply_to_match:["select public.apply_to_match($1,$2,$3,$4)",["p_match_id","p_terms_version","p_requested_count","p_message"]],
  confirm_match_request:["select public.confirm_match_request($1,$2)",["p_request_id","p_host_note"]],
  beta_case:["select public.beta_case($1,$2,$3,$4)",["p_kind","p_match_id","p_target_id","p_note"]],
  my_attendance:["select public.my_attendance()",[]],
  beta_attendance_list:["select public.beta_attendance_list()",[]],
  beta_record_attendance:["select public.beta_record_attendance($1,$2,$3,$4)",["p_request_id","p_outcome","p_refunded","p_version"]],
  dispute_attendance:["select public.dispute_attendance($1,$2)",["p_request_id","p_note"]],
};

async function adapter(req) {
  const { pathname, searchParams: query } = new URL(req.url,apiOrigin);
  const actor = sessions.get(req.headers.authorization);
  if (pathname === "/auth/v1/user") {
    assert.ok(actor);
    return actor.user;
  }
  const db = actor?.db ?? visitor;
  if (pathname.startsWith("/rest/v1/rpc/")) {
    const name = pathname.split("/").at(-1);
    assert.ok(Object.hasOwn(rpc,name), "Unexpected RPC "+name);
    if (Object.hasOwn(signupCalls,name)) signupCalls[name]++;
    const [sql,keys] = rpc[name];
    let input = "";
    for await (const chunk of req) input += chunk;
    const params = JSON.parse(input || "{}");
    return scalar(db,sql,keys.map(k=>params[k]));
  }
  assert.equal(req.method,"GET");
  const table = pathname.split("/").at(-1);
  assert.ok(["profiles","matches","match_requests","request_activity_dismissals","notification_reads"].includes(table));
  // Only uninterrupted column names are interpolated. All input values are
  // bound parameters. All connections serving the adapter have switched roles.
  const columns = query.get("select").split(",");
  assert.ok(columns.every(c => /^[a-z_]+$/.test(c)));
  const where = [], args = [];
  for (const [key,str] of query) {
    if (["select","order","limit"].includes(key)) continue;
    assert.ok(/^[a-z_]+$/.test(key));
    if (key==="or" && table==="matches") {
      // Match the two exact PostgREST expressions emitted by the feed. Dynamic
      // cursor values remain bound, never interpreted as SQL.
      if (str!=="(remaining_slots.gt.0,team_remaining.eq.true)") {
        const cursor=/^\(and\(or\(start_at\.gt\.([^,]+),and\(start_at\.eq\.([^,]+),id\.gt\.([a-f0-9-]{36})\)\),or\(remaining_slots\.gt\.0,team_remaining\.eq\.true\)\)\)$/i.exec(str);
        assert.ok(cursor,"Unexpected feed filter");
        assert.equal(cursor[1],cursor[2]);
        args.push(cursor[1],cursor[3]);
        where.push("(start_at,id)>($"+(args.length-1)+"::timestamptz,$"+args.length+"::uuid)");
      }
      where.push("(remaining_slots>0 or team_remaining)");
      continue;
    }
    const dot = str.indexOf(".");
    const op = str.slice(0,dot);
    const value = str.slice(dot+1);
    if (op==="in") {
      args.push(value.slice(1,-1).split(","));
      where.push(key+"::text=any($"+args.length+"::text[])");
    } else {
      assert.ok(["eq","neq","gt","lt"].includes(op));
      args.push(value);
      where.push(key+({eq:"=",neq:"<>",gt:">",lt:"<"})[op]+"$"+args.length);
    }
  }
  let suffix="";
  if (query.has("order")) {
    const terms=query.get("order").split(",").map(term=>{
      const parsed=/^([a-z_]+)\.(asc|desc)$/.exec(term);
      assert.ok(parsed,"Unexpected sort");
      return parsed[1]+" "+parsed[2];
    });
    suffix+=" order by "+terms.join(",");
  }
  if (query.has("limit")) {
    assert.match(query.get("limit"),/^\d+$/);
    args.push(query.get("limit"));
    suffix+=" limit $"+args.length;
  }
  const rows = await read(db,"select "+columns.join(",")+" from public."+table+
    (where.length?" where "+where.join(" and "):"")+suffix,args);
  if (req.headers.accept?.includes("vnd.pgrst.object")) {
    assert.equal(rows.length,1);
    return rows[0];
  }
  return rows;
}

const api = createServer(async (req,res) => {
  res.setHeader("Content-Type","application/json");
  res.setHeader("Access-Control-Allow-Origin",appOrigin);
  res.setHeader("Access-Control-Allow-Headers","*");
  res.setHeader("Access-Control-Allow-Methods","GET,POST,OPTIONS");
  try {
    if (req.method!=="OPTIONS" && req.url!=="/auth/v1/user" &&
        socialFixture(req,(status,body)=>{ res.statusCode=status; res.end(JSON.stringify(body)); },res)) return;
    res.end(JSON.stringify(req.method==="OPTIONS"?{}:await adapter(req)));
  } catch (error) {
    failures.push([req.url.split("?")[0],error.message]);
    res.writeHead(400);
    res.end(JSON.stringify({message:"FIXTURE_ERROR"}));
  }
});

let app,browser;
async function pageFor(actor, bearer) {
  const context = await browser.newContext({viewport:{width:390,height:844},timezoneId:"Asia/Seoul"});
  await context.route("**/*",route=>{
    const request=route.request();
    if (bearer && (request.url().split("#")[0].includes(bearer) || request.headers().referer?.includes(bearer))) {
      failures.push(["invite","Unexpected token in URL or referrer"]);
    }
    return [appOrigin,apiOrigin].includes(new URL(request.url()).origin) ?route.continue():route.abort();
  });
  if (actor) {
    const token = "fixture-"+randomUUID();
    const user = { id:actor.uid, email:actor.uid+"@example.invalid", email_confirmed_at:new Date().toISOString(),
      is_anonymous:false,aud:"authenticated",role:"authenticated",app_metadata:{},user_metadata:{} };
    sessions.set("Bearer "+token,{ user, db:actor.db });
    const session = {user,access_token:token,refresh_token:"unused-local",token_type:"bearer",
      expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600};
    await context.addCookies([{url:appOrigin,name:"sb-127-auth-token",
      value:"base64-"+Buffer.from(JSON.stringify(session)).toString("base64url")}]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on("pageerror",error=>failures.push(["UI",error.message]));
  return page;
}

const button = (page,name)=>page.getByRole("button",{name,exact:true});
async function browse(page) {
  await page.locator('main [aria-busy="false"]').first().waitFor();
  await page.getByRole("link",{name:"로그인",exact:true}).waitFor();
  assert.equal(await page.locator('a[href^="/signup"],form[action="/auth/start"]').count(),0);
  assert.equal(await page.getByText("회원가입",{exact:true}).count(),0);
  await page.locator('a[href="/home"]').first().waitFor();
}
async function loginForm(page,returnTo) {
  const login=button(page,"카카오로 계속하기");
  await login.waitFor();
  const form=page.locator('form[action="/auth/start"]').filter({has:login});
  assert.equal(await form.getAttribute("method"),"post");
  assert.equal(await form.locator('input[name="provider"]').inputValue(),"kakao");
  assert.equal(await form.locator('input[name="returnTo"]').inputValue(),returnTo);
  assert.equal(await page.locator('input[name="invite"]:visible').count(),0);
  assert.equal(await page.getByPlaceholder("앱에서 보일 이름").count(),0);
  return login;
}
async function firstVisit(page,path) {
  await page.getByRole("heading",{name:"처음 한 번만 알려주세요",exact:true}).waitFor();
  const url=new URL(page.url());
  assert.equal(url.origin,appOrigin);
  assert.equal(url.pathname+url.search,path);
  assert.equal(url.hash,"");
}
async function completeDetails(page,submit) {
  assert.equal(await page.locator("input:checked").count(),0);
  await page.getByPlaceholder("앱에서 보일 이름").fill("선수0");
  await button(page,"30대").click();
  await button(page,"초급").click();
  const checks=await page.getByRole("checkbox").all();
  assert.equal(checks.length,3);
  for (const checkbox of checks) await checkbox.check();
  await button(page,submit).click();
}
async function firstHost(root,uid) {
  const page=await pageFor(null);
  const starts=[];
  page.on("request",request=>{
    if (request.url()===appOrigin+"/auth/start") starts.push(request.method());
  });
  async function writes(n) {
    assert.deepEqual(signupCalls,{group_signup:0,open_signup:n});
    assert.deepEqual(await scalar(root,`select jsonb_build_array(
      (select count(*) from footlink_private.members where user_id=$1),
      (select count(*) from footlink_private.consent_receipts where user_id=$1 and adult and collection and sharing),
      (select count(*) from public.profiles where auth_user_id=$1 and nickname='선수0'),
      (select count(*) from public.matches),(select count(*) from public.match_requests),
      footlink_private.reserved_invites())`,[uid]),[n,n,n,0,0,0]);
  }
  await page.goto(appOrigin+"/");
  await browse(page);
  await page.getByRole("link",{name:"용병 모집하기",exact:true}).click();
  await page.waitForURL(appOrigin+"/create");
  const login=await loginForm(page,createReturn);
  assert.equal(page.url(),appOrigin+"/create");
  assert.deepEqual(starts,[]);
  await writes(0);
  await login.click();
  await firstVisit(page,createReturn);
  assert.deepEqual(starts,["POST"]);
  await writes(0);
  await completeDetails(page,"모집 작성하기");
  await page.waitForURL(appOrigin+"/create");
  for (const reload of [false,true]) {
    if (reload) await page.reload();
    await page.getByLabel("경기 시작 시간 선택").waitFor();
    await page.getByText("지난 모집 글 복사",{exact:true}).waitFor();
    assert.equal(await button(page,"카카오로 계속하기").count(),0);
    assert.equal(await page.getByPlaceholder("앱에서 보일 이름").count(),0);
    assert.deepEqual(starts,["POST"]);
    await writes(1);
  }
  await page.context().close();
  assert.deepEqual(failures,[]);
  console.log("PASS empty home to first recruitment, one simulated Kakao login, one consent and profile, no auto-publish or repeat on reload");
}
async function liveSession(root,{db,uid}) {
  const sid=randomUUID();
  await root.query("insert into auth.sessions values($1,$2,null)",[sid,uid]);
  await root.query("insert into auth.identities values($1,'kakao')",[uid]);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({session_id:sid})]);
}
// Run against the real actions, role-scoped PostgREST fixture and disposable DB.
// The opponent fills only its own seat. Closing and reopening must preserve
// that decision on the original URL and allow a player to take the last place.
async function roleFlow(root, host, captain, keeper) {
  const title="동탄 혼합 모집";
  const id=await scalar(host.db,"select public.beta_publish($1)",[{
    ...fixture.listing,title,region_slug:"hwaseong",address:"화성시 동탄대로",lat:37.2,lng:127.1,
    total_slots:1,position_slots:{goalkeeper:1},team_fee:35000,
    start_at:new Date(Date.now()+90*60000).toISOString(),
  }]);
  const path=appOrigin+"/match/"+id;
  async function balances(status,individual,team) {
    assert.deepEqual(await scalar(root,`select jsonb_build_array(status,remaining_slots,
      (position_remaining->>'goalkeeper')::integer,team_remaining,
      (select count(*) from public.match_requests where match_id=$1 and status='confirmed'))
      from public.matches where id=$1`,[id]),[status,individual,individual,team,2-individual-Number(team)]);
  }
  const organizer=await pageFor(host), representative=await pageFor(captain), player=await pageFor(keeper);
  const listing=organizer.locator("article").filter({hasText:title,visible:true}).first();
  const submissions=async (page,team)=>{
    await page.goto(path);
    await button(page,"참여 요청").click();
    const dialog=page.getByRole("dialog");
    const send=button(dialog,"참여 요청 보내기");
    await send.waitFor();
    if (team) {
      assert.equal(await send.isDisabled(),true);
      await button(dialog,"골키퍼").click();
      await dialog.getByText("10,000원",{exact:true}).waitFor();
      await button(dialog,"상대팀 대표").click();
      await dialog.getByText("35,000원",{exact:true}).waitFor();
      assert.equal(await dialog.getByText("1인 참가비",{exact:true}).count(),0);
    } else {
      await dialog.getByText(/골키퍼 신청/).waitFor();
      assert.equal(await button(dialog,"상대팀 대표").count(),0);
      await dialog.getByText("10,000원",{exact:true}).waitFor();
    }
    await send.click();
    await page.getByText("참여 요청을 전송했어요").filter({visible:true}).first().waitFor();
    const request=await scalar(root,"select id from public.match_requests where match_id=$1 and request_role=$2",
      [id,team?"team":"goalkeeper"]);
    assert.deepEqual(await scalar(team?captain.db:keeper.db,"select public.beta_contacts($1)",[[request]]),{});
    await organizer.goto(appOrigin+"/activity?tab=listings");
    await button(listing,"참가 확정").click();
    const decision=organizer.getByRole("dialog");
    await decision.getByText(team?/상대팀 신청입니다/:/골키퍼 신청입니다/).waitFor();
    await button(decision,"참가 확정하기").click();
    await decision.waitFor({state:"hidden"});
    assert.deepEqual(await scalar(team?captain.db:keeper.db,"select public.beta_contacts($1)",[[request]]),
      {[request]:fixture.listing.contact_link});
  };
  await submissions(representative,true);
  await balances("open",1,false);
  await button(listing,"모집 마감").click();
  await button(organizer.getByRole("dialog"),"모집 마감하기").click();
  await button(listing,"다시 모집하기").waitFor();
  await balances("matched",1,false);
  await button(listing,"다시 모집하기").click();
  await button(organizer.getByRole("dialog"),"다시 모집하기").click();
  await button(listing,"모집 마감").waitFor();
  await balances("open",1,false);
  await submissions(player,false);
  await balances("matched",0,false);
  await Promise.all([organizer,representative,player].map(page=>page.context().close()));
  assert.deepEqual(failures,[]);
  console.log("PASS authenticated UI + PostgreSQL: opponent price, role choice, manual close/reopen, keeper fills same URL");
}

async function run() {
  const root = await fixture.open();
  visitor = await fixture.open();
  await visitor.query("set role anon");
  const host = await fixture.member(root,"테스트총무");
  const op=await fixture.member(root,"테스트운영자");
  await root.query("insert into footlink_private.operators(user_id) values($1)",[op.uid]);
  // The OAuth identity has a valid synthetic session but no membership, consent
  // or profile. Its database role is reached only through the PKCE access token.
  const newcomer = {db:await fixture.open(),uid:socialUser.id};
  await root.query("insert into auth.users values($1,$2,now(),false)",[newcomer.uid,socialUser.email]);
  await newcomer.db.query("set role authenticated");
  await newcomer.db.query("select set_config('request.jwt.claim.sub',$1,false)",[newcomer.uid]);
  for (const account of [host,op,newcomer]) await liveSession(root,account);
  sessions.set("Bearer "+socialAccess,{user:socialUser,db:newcomer.db});
  const players = [newcomer,...await Promise.all(Array.from({length:7},(_,i)=>fixture.member(root,"선수"+(i+1))))];
  const game = createOnly ? null : await scalar(host.db,"select public.beta_publish($1)",[{ ...fixture.listing,
    total_slots:1,start_at:new Date(Date.now()+45*60000).toISOString() }]);
  await scalar(op.db,"select public.save_launch_checks(true,true,true,true)");
  await scalar(op.db,"select public.direct_open('격리 브라우저 검증')");
  api.listen(15422,"127.0.0.1");
  await once(api,"listening");
  app = spawn(process.execPath,["--import","./test/mock-nav-provider.mjs","node_modules/.bin/next","start","-H","127.0.0.1","-p","3100"],{
    cwd,env,stdio:["ignore","pipe","inherit"],
  });
  let ready=false;
  app.stdout.on("data", chunk=>{ if (chunk.toString().includes("Ready in")) ready=true; });
  for(let i=0;i<100 && !ready && app.exitCode===null;i++) await wait(100);
  assert.ok(ready);
  browser=await chromium.launch({executablePath:process.env.LOCAL_CHROMIUM || undefined});
  if (process.env.FOOTLINK_PLAIN_SIGNUP === "roles") return roleFlow(root,host,players[1],players[2]);
  if (createOnly) return withSocialFixture(()=>firstHost(root,newcomer.uid));
  const matchUrl=appOrigin+"/match/"+game;
  // Use the actual button (including an operator's own match), then pass
  // the URL the organizer received to a separate signed-out browser.
  async function issueFromMatch(owner,reviewer,id) {
    const sender=await pageFor(owner);
    const path=appOrigin+"/match/"+id;
    await sender.goto(path);
    await button(sender,"초대 링크 공유").click();
    await sender.getByText(/운영자의 대관 확인이 필요해요/).waitFor();
    assert.equal(await button(sender,"내 경기 대관 확인").count(),0);
    if (owner===op) await sender.getByText(/다른 운영자가 확인해야 해요/).waitFor();
    assert.equal(await button(sender,"가입 링크 만들기").count(),0);
    await button(sender,"초대창 닫기").click();
    assert.equal(await scalar(reviewer.db,"select public.review_venue($1,1,true)",[id]),true);
    await sender.reload();
    await button(sender,"초대 링크 공유").click();
    assert.equal(await sender.getByRole("combobox",{name:"신규 가입 인원"}).inputValue(),"5");
    await button(sender,"가입 링크 만들기").click();
    const url=await sender.getByLabel("경기 가입 링크",{exact:true}).inputValue();
    const summary=await scalar(owner.db,"select public.match_invite_link('status',$1)",[id]);
    assert.equal(summary.status,"active");
    assert.equal(summary.capacity,5);
    assert.equal(Object.hasOwn(summary,"token"),false);
    assert.equal(url.split("#")[0],path);
    const token=url.split("#invite=")[1];
    assert.match(token,/^[a-f0-9]{64}$/);
    await sender.context().close();
    return {token,revision:summary.revision,url};
  }
  const invitation=await issueFromMatch(host,op,game);
  const href=plain ? matchUrl : invitation.url;
  const player = await pageFor(null,invitation.token);
  const review = page => page.getByText(/모집자가 수락하면 참석이 확정됩니다/).filter({visible:true}).first().waitFor();
  async function assertEnrollment(n) {
    const used = plain ? 0 : n;
    assert.deepEqual(signupCalls,{group_signup:used,open_signup:plain ? n : 0});
    assert.deepEqual(await scalar(root,`select jsonb_build_array(
      (select joined from footlink_private.group_links where id=$1),footlink_private.reserved_invites(),
      (select count(*) from footlink_private.invites where group_id=$1 and consumed_by=$2),
      (select count(*) from footlink_private.members where user_id=$2),
      (select count(*) from footlink_private.consent_receipts where user_id=$2 and adult and collection and sharing),
      (select count(*) from public.profiles where auth_user_id=$2 and nickname='선수0'),
      (select count(*) from public.match_requests where match_id=$3),
      (select remaining_slots from public.matches where id=$3))`,[invitation.revision,newcomer.uid,game]),
    [used,5-used,used,n,n,n,0,1]);
  }
  await withSocialFixture(async()=>{
    const starts=[];
    player.on("request",request=>{
      if (request.url()===appOrigin+"/auth/start") starts.push(request.method());
    });
    if (plain) {
      await player.goto(appOrigin+"/");
      await browse(player);
      for (const path of ["/signup","/signup?returnTo=%2Fprofile"]) {
        await player.goto(appOrigin+path);
        await player.waitForURL(appOrigin+"/home");
        assert.equal(await player.locator('form[action="/auth/start"]').count(),0);
      }
      for (const path of ["/profile","/account"]) {
        await player.goto(appOrigin+path);
        if (path==="/account") await loginForm(player,"/account");
        else {
          await player.getByText("경기를 신청하거나 모집할 때 프로필을 설정할 수 있어요.",{exact:true}).waitFor();
          assert.equal(await button(player,"카카오로 계속하기").count(),0);
        }
        assert.equal(await player.locator('a[href^="/signup"], input[name="consent"]:visible').count(),0);
        assert.equal(await player.getByPlaceholder("앱에서 보일 이름").count(),0);
      }
      await player.goto(appOrigin+"/create");
      await loginForm(player,createReturn);
      assert.equal(player.url(),appOrigin+"/create");
      const code=player.locator('input[name="invite"]');
      assert.equal(await code.count(),1);
      assert.equal(await code.isVisible(),false);
      await assertEnrollment(0);
      console.log("PASS public browsing without signup, old signup bookmark returns to listings, recruitment offers Kakao in place");
    }
    await player.goto(href);
    await player.waitForURL(matchUrl);
    await assertEnrollment(0);
    await player.reload();
    assert.equal(player.url(),matchUrl);
    await assertEnrollment(0);
    await button(player,"참여 요청").waitFor();
    assert.equal(await button(player,"카카오로 계속하기").count(),0);
    assert.deepEqual(starts,[]);
    await button(player,"참여 요청").click();
    const next=plain ? "/signup?returnTo="+encodeURIComponent("/match/"+game) : "/join";
    if (plain) await button(player.getByRole("dialog"),"카카오로 계속하기").waitFor();
    else await player.waitForURL(appOrigin+next);
    const login=await loginForm(player,next);
    assert.equal(player.url(),plain ? matchUrl : appOrigin+"/join");
    assert.deepEqual(starts,[]);
    await login.click();
    await firstVisit(player,next);
    assert.equal(await player.locator('input[name="invite"]').count(),0);
    assert.deepEqual(starts,["POST"]);
    await assertEnrollment(0);
    await completeDetails(player,"참여 내용 확인");
    await player.waitForURL(matchUrl);
    await review(player);
    await assertEnrollment(1);
    assert.equal(await player.evaluate(t=>JSON.stringify([localStorage,sessionStorage]).includes(t),invitation.token),false);
  });
  const returning=await player.context().newPage();
  returning.setDefaultTimeout(9000);
  await returning.goto(href);
  await returning.waitForURL(matchUrl);
  await button(returning,"참여 요청").click();
  await review(returning);
  assert.equal(returning.url(),matchUrl);
  await assertEnrollment(1);
  await returning.close();
  console.log(plain
    ? "PASS in-place Kakao from ordinary match, simulated PKCE, consent, same-game review, all five reservations preserved"
    : "PASS guest match link, simulated Kakao PKCE, one consent and membership, automatic same-game review, returning member with no extra seat");
  await button(player,"참여 요청 보내기").click();
  await player.getByText("참여 요청을 전송했어요").filter({visible:true}).first().waitFor();
  await Promise.all(players.slice(1).map(p=>scalar(p.db,"select public.apply_to_match($1,1)",[game])));
  const ids = (await read(root,"select id from public.match_requests")).map(r=>r.id);
  assert.equal(ids.length,8);
  const visible = async () => (await Promise.all(players.map(p=>scalar(p.db,
    "select public.beta_contacts($1)", [ids])))).filter(row=>Object.keys(row).length).length;
  assert.equal(await visible(),0);
  await player.goto(appOrigin+"/activity");
  await player.getByText("모집자 확인 대기").filter({visible:true}).first().waitFor();
  assert.equal(await button(player,"전화하기").count(),0);
  const organizer = await pageFor(host);
  await organizer.goto(appOrigin+"/activity?tab=listings");
  await organizer.getByText("선수0",{exact:true}).filter({visible:true}).first().waitFor();
  const pending = organizer.locator("div").filter({has:organizer.getByText("선수0",{exact:true})})
    .filter({has:button(organizer,"참가 확정")}).last();
  await button(pending,"참가 확정").click();
  await button(organizer,"참가 확정하기").click();
  await organizer.locator("article span").filter({hasText:/^모집 마감$/,visible:true}).first().waitFor();
  assert.equal(await visible(),1);
  assert.equal(await scalar(root,"select count(*)::int from public.match_requests where status='expired'"),7);
  await player.reload();
  await button(player,"전화하기").waitFor();
  assert.equal((await player.content()).includes(fixture.listing.contact_link),false);
  await player.getByRole("link",{name:"신고·차단",exact:true}).click();
  await player.locator('[name=kind]').filter({visible:true}).selectOption("safety");
  await player.locator('[name=note]').filter({visible:true}).fill("격리 시험 현장 안전 확인");
  await button(player,"신고 접수하기").click();
  await player.getByText(/접수했어요/).filter({visible:true}).first().waitFor();
  assert.equal(await visible(),0);
  assert.equal(await scalar(visitor,"select count(*)::int from public.matches"),0);
  await player.goto(appOrigin+"/activity");
  await player.getByText(/재개 안내 전에는 방문하지 마세요/).filter({visible:true}).first().waitFor();
  assert.equal(await button(player,"전화하기").count(),0);
  console.log("PASS browser + isolated PostgreSQL: player applies, 8 compete for 1, host confirms, safety report blocks contact and public visibility");
  const ticket=await scalar(root,"select id from footlink_private.cases where kind='safety'");
  const resolve = (id,action) => scalar(op.db,"select public.beta_moderate($1,$2,'검토 완료')",[id,action]);
  await resolve(ticket,"resolve");
  await resolve(ticket,"release");
  assert.equal(await visible(),1);
  // Move only the synthetic game's kickoff, then use the actual forms.
  await root.query("update public.matches set start_at=now()-interval '2 hours' where id=$1", [game]);
  assert.equal(await visible(),0);
  await organizer.goto(appOrigin+"/attendance");
  await button(organizer,"무단 불참").click();
  await button(organizer,"해당 없음").click();
  await button(organizer,"기록 저장").click();
  await organizer.getByRole("status").filter({hasText:"무단 불참",visible:true}).waitFor();
  await player.goto(appOrigin+"/attendance#mine");
  await player.locator("#mine summary").filter({hasText:"무단 불참",visible:true}).click();
  await player.locator("#mine [name=note]").filter({visible:true}).fill("현장 출석 확인 요청");
  await button(player,"출석 정정 요청").click();
  await player.getByText(/정정 검토 중|정정 요청을 접수/).filter({visible:true}).first().waitFor();
  assert.equal(await scalar(root,"select disputed from footlink_private.attendance"),true);
  await organizer.reload();
  await organizer.getByText(/정정 요청이 접수됐어요/).filter({visible:true}).first().waitFor();
  await button(organizer,"수정").click();
  await button(organizer,"출석").click();
  await button(organizer,"기록 저장").click();
  await organizer.getByRole("status").filter({hasText:"출석",visible:true}).waitFor();
  await resolve(await scalar(root,"select id from footlink_private.cases where attendance_request is not null"),"resolve");
  await player.reload();
  await player.locator("#mine summary").filter({hasText:"출석",visible:true}).waitFor();
  assert.equal(await scalar(root,"select disputed from footlink_private.attendance"),false);
  // In a one-operator launch the booking must still be checked deliberately.
  // A visitor sees who did the check, never the host's private contact.
  await scalar(op.db,"select public.beta_control('pause',null,null)");
  const soloGame=await scalar(op.db,"select public.beta_publish($1)",[{
    ...fixture.listing,title:"혼자 운영 구장",start_at:new Date(Date.now()+6*3600000).toISOString(),
  }]);
  const soloPath=appOrigin+"/match/"+soloGame;
  const soloPage=await pageFor(op);
  await soloPage.goto(soloPath);
  await button(soloPage,"초대 링크 공유").click();
  const checkBooking=button(soloPage,"내 경기 대관 확인");
  await checkBooking.waitFor();
  const dialog=soloPage.getByRole("dialog");
  await dialog.getByText("혼자 운영 구장",{exact:true}).waitFor();
  await dialog.getByText(fixture.listing.address,{exact:true}).waitFor();
  assert.match(await dialog.innerText(),/\d{2}:\d{2} – (다음 날 )?\d{2}:\d{2}/);
  assert.equal(await button(soloPage,"가입 링크 만들기").count(),0);
  const ack=dialog.getByRole("checkbox");
  assert.equal(await ack.isChecked(),false);
  await checkBooking.click();
  assert.equal(await scalar(root,"select venue_verified from public.matches where id=$1",[soloGame]),false);
  await ack.check();
  await checkBooking.click();
  await dialog.getByText("내 경기의 대관 확인을 저장했어요.").waitFor();
  const setup=dialog.getByRole("link",{name:"운영자 도구에서 가입 설정 확인",exact:true});
  assert.equal(await setup.getAttribute("href"),"/ops#launch-checks");
  assert.equal(await button(soloPage,"가입 링크 만들기").count(),0);
  assert.equal(await scalar(visitor,"select public.beta_invites_open()"),false);
  const signupPage = plain ? await pageFor(null) : null;
  if (signupPage) {
    await signupPage.goto(appOrigin+createReturn);
    await signupPage.getByText("지금은 신규 가입을 받지 않아요. 기존 회원은 계속 이용할 수 있어요.",{exact:true}).waitFor();
    await signupPage.getByRole("link",{name:"기존 회원 로그인",exact:true}).waitFor();
    assert.equal(await button(signupPage,"카카오로 계속하기").count(),0);
  }
  assert.equal(await scalar(op.db,"select public.direct_open('격리 브라우저 재개')"),true);
  if (signupPage) {
    await signupPage.reload();
    await button(signupPage,"카카오로 계속하기").waitFor();
    await signupPage.context().close();
    console.log("PASS operator pause blocks ordinary signup and retains member login, reopening restores signup");
  }
  await button(soloPage,"다시 조회").click();
  await button(soloPage,"가입 링크 만들기").waitFor();
  assert.equal(await scalar(root,"select venue_verified and venue_self_verified from public.matches where id=$1",[soloGame]),true);
  assert.equal(await scalar(root,"select count(*)::int from footlink_private.group_links where match_id=$1",[soloGame]),0);
  assert.equal(await dialog.getByRole("combobox",{name:"신규 가입 인원"}).inputValue(),"5");
  await button(soloPage,"가입 링크 만들기").click();
  const url=await soloPage.getByLabel("경기 가입 링크",{exact:true}).inputValue();
  assert.equal(url.split("#")[0],soloPath);
  const token=url.split("#invite=")[1];
  assert.match(token,/^[a-f0-9]{64}$/);
  assert.equal((await scalar(visitor,"select public.group_invite_info($1)",[token])).status,"open");
  const visitorPage=await pageFor(null,token);
  await visitorPage.goto(url);
  await visitorPage.waitForURL(soloPath);
  await visitorPage.getByText(/모집자인 운영자가 직접 확인/).first().waitFor();
  assert.equal(await visitorPage.getByText(/운영자가 예약 내역 대조/).count(),0);
  assert.equal(await button(visitorPage,"내 경기 대관 확인").count(),0);
  assert.equal(await button(visitorPage,"초대 링크 공유").count(),0);
  assert.equal((await visitorPage.locator("body").innerText()).includes(fixture.listing.contact_link),false);
  await visitorPage.context().close();
  await soloPage.context().close();
  assert.equal(await scalar(op.db,"select public.review_venue($1,1,false)",[soloGame]),true);
  assert.equal((await scalar(visitor,"select public.group_invite_info($1)",[token])).status,"revoked");
  console.log("PASS single operator manually checks date and venue in their game, issues a link, public self-check label, withdrawal stops signup");

  const secondOp=await fixture.member(root,"검토자");
  await liveSession(root,secondOp);
  await root.query("insert into footlink_private.operators(user_id) values($1)",[secondOp.uid]);
  const opGame=await scalar(op.db,"select public.beta_publish($1)",[{...fixture.listing,title:"운영자 경기 구장"}]);
  await assert.rejects(scalar(op.db,"select public.review_venue($1,1,true)",[opGame]),/REVIEW_UNAVAILABLE/);
  const opInvite=await issueFromMatch(op,secondOp,opGame);
  assert.equal((await scalar(visitor,"select public.group_invite_info($1)",[opInvite.token])).status,"open");
  console.log("PASS multiple operators require independent review before the owner can invite");
  if (plain) {
    await roleFlow(root,host,players[1],players[2]);
    // Keep the last organizer's five real reservations. Only pad the roster
    // after all participant and operator journeys in this disposable cluster.
    const guest=await pageFor(null);
    async function checkLimit(count,state,headline,details) {
      await root.query(`insert into footlink_private.members(user_id,consent_version)
        select gen_random_uuid(),'2027-01-01.v2' from generate_series(1,$1::bigint-footlink_private.active_members())`,[count]);
      assert.deepEqual(await scalar(root,`select jsonb_build_array(footlink_private.active_members(),
        footlink_private.reserved_invites())`),[count,100-count]);
      assert.equal(await scalar(visitor,"select public.open_signup_status()"),state);
      await guest.goto(appOrigin+"/");
      await browse(guest);
      await guest.goto(appOrigin+createReturn);
      await guest.getByText(headline+". "+details,{exact:true}).waitFor();
      await guest.getByRole("link",{name:"기존 회원 로그인",exact:true}).waitFor();
      assert.equal(await button(guest,"카카오로 계속하기").count(),0);
    }
    await checkLimit(95,"reserved","남은 가입 자리는 초대용으로 예약돼 있어요","받은 초대 링크가 있다면 그 링크로 가입해 주세요.");
    assert.equal((await scalar(op.db,"select public.match_invite_link('revoke',$1)",[opGame])).status,"revoked");
    await checkLimit(100,"full","회원 정원 100명이 찼어요","기존 회원은 계속 이용할 수 있어요.");
    await guest.context().close();
    assert.deepEqual(signupCalls,{group_signup:0,open_signup:1});
    console.log("PASS public browsing, contextual distinction between reserved seats and 100 members, retaining existing login");
  }
  assert.deepEqual(failures,[]);
  console.log("PASS browser + isolated PostgreSQL: release, kickoff revocation, attendance dispute and verified correction");
}
try {
  await run();
} finally {
  if(failures.length) console.error(failures.slice(0,6));
  await browser?.close();
  if(app && app.exitCode===null) { app.kill(); await once(app,"exit"); }
  api.closeAllConnections();
  api.close();
  await Promise.allSettled(fixture.clients.map(c=>c.end()));
}
