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

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const appOrigin = "http://127.0.0.1:3100";
const apiOrigin = "http://127.0.0.1:15422";
const dir = cwd + ".next/static/chunks/";
assert.ok(readdirSync(dir,{recursive:true}).some(f => f.endsWith(".js") && readFileSync(dir+f,"utf8").includes(apiOrigin)),
  "Run node test/connected-local.mjs first with its loopback-only build");
const env = {
  ...process.env, NEXT_TELEMETRY_DISABLED:"1", NEXT_PUBLIC_APP_DATA_SOURCE:"supabase",
  NEXT_PUBLIC_SUPABASE_URL:apiOrigin,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"local-test-placeholder",
  NEXT_PUBLIC_FOOTLINK_AGGREGATES:"false", FOOTLINK_SUPPORT_EMAIL:"ops@example.invalid",
  FOOTLINK_PRIVACY_OWNER:"가상 운영 담당", FOOTLINK_PRIVACY_RETENTION:"개인정보 항목별 보관 및 파기 검토용 가상 문구",
  FOOTLINK_PRIVACY_PROCESSORS:"개인정보 수탁처 확인용 가상 문구", FOOTLINK_PRIVACY_TRANSFER:"국외 처리 확인용 가상 문구",
};
const sessions = new Map();
const failures = [];
let visitor;
const read = async (db, sql, args=[]) => (await db.query(sql,args)).rows;
const scalar = async (db,sql,args=[]) => Object.values((await read(db,sql,args))[0])[0];
const rpc = {
  beta_profiles:["select public.beta_profiles($1)",["p_ids"]],
  beta_status:["select public.beta_status()",[]],
  beta_alerts:["select public.beta_alerts($1)",["p_scope"]],
  beta_event:["select public.beta_event($1,$2,$3)",["p_event","p_match_id","p_reason"]],
  beta_inbox:["select public.beta_inbox()",[]],
  beta_contact_status:["select public.beta_contact_status($1)",["p_ids"]],
  close_expired_matches:["select public.close_expired_matches()",[]],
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
    const dot = str.indexOf(".");
    const op = str.slice(0,dot);
    const value = str.slice(dot+1);
    if (op==="in") {
      args.push(value.slice(1,-1).split(","));
      where.push(key+"::text=any($"+args.length+"::text[])");
    } else {
      assert.ok(["eq","gt"].includes(op));
      args.push(value);
      where.push(key+(op==="gt"?">":"=")+"$"+args.length);
    }
  }
  const rows = await read(db,"select "+columns.join(",")+" from public."+table+
    (where.length?" where "+where.join(" and "):""),args);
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
    res.end(JSON.stringify(req.method==="OPTIONS"?{}:await adapter(req)));
  } catch (error) {
    failures.push([req.url.split("?")[0],error.message]);
    res.writeHead(400);
    res.end(JSON.stringify({message:"FIXTURE_ERROR"}));
  }
});

let app,browser;
async function pageFor(actor) {
  const context = await browser.newContext({viewport:{width:390,height:844},timezoneId:"Asia/Seoul"});
  await context.route("**/*",route=> [appOrigin,apiOrigin].includes(new URL(route.request().url()).origin)
    ?route.continue():route.abort());
  const token = "fixture-"+randomUUID();
  const user = { id:actor.uid, email:actor.uid+"@example.invalid", email_confirmed_at:new Date().toISOString(),
    is_anonymous:false,aud:"authenticated",role:"authenticated",app_metadata:{},user_metadata:{} };
  sessions.set("Bearer "+token,{ user, db:actor.db });
  const session = {user,access_token:token,refresh_token:"unused-local",token_type:"bearer",
    expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600};
  await context.addCookies([{url:appOrigin,name:"sb-127-auth-token",
    value:"base64-"+Buffer.from(JSON.stringify(session)).toString("base64url")}]);
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on("pageerror",error=>failures.push(["UI",error.message]));
  return page;
}

const button = (page,name)=>page.getByRole("button",{name,exact:true});
try {
  const root = await fixture.open();
  visitor = await fixture.open();
  await visitor.query("set role anon");
  const host = await fixture.member(root,"테스트총무");
  const players = await Promise.all(Array.from({length:8},(_,i)=>fixture.member(root,"선수"+i)));
  const game = await scalar(host.db,"select public.beta_publish($1)",[{ ...fixture.listing,
    total_slots:1,start_at:new Date(Date.now()+45*60000).toISOString() }]);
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
  const player = await pageFor(players[0]);
  await player.goto(appOrigin+"/match/"+game);
  await button(player,"참여 요청").click();
  await player.getByText(/총무가 수락하면 참석이 확정됩니다/).filter({visible:true}).first().waitFor();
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
  const op=await fixture.member(root,"테스트운영자");
  await root.query("insert into footlink_private.operators(user_id) values($1)",[op.uid]);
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
  assert.deepEqual(failures,[]);
  console.log("PASS browser + isolated PostgreSQL: release, kickoff revocation, attendance dispute and verified correction");
} finally {
  if(failures.length) console.error(failures.slice(0,6));
  await browser?.close();
  if(app && app.exitCode===null) { app.kill(); await once(app,"exit"); }
  api.closeAllConnections();
  api.close();
  await Promise.allSettled(fixture.clients.map(c=>c.end()));
}
