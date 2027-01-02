// An isolated build of the connected UI with loopback-only synthetic HTTP responses.
// Never try the enrollment scenario unless the app under test was just built here.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import { probe } from "../scripts/launch-watch.mjs";
import { socialFixture, checkSocial, checkSocialBrowser } from "./social-connected.mjs";
import { makeJoinFixture } from "./connected-join.mjs";
import { createRecoveryFixture } from "./connected-recovery.mjs";
import { createGroupOpsFixture } from "./connected-group-ops.mjs";
const appOrigin = "http://127.0.0.1:3100";
const apiOrigin = "http://127.0.0.1:15422";
const env = {
  ...process.env,
  FOOTLINK_OAUTH_PROVIDERS:"kakao,google", FOOTLINK_OAUTH_ORIGIN:appOrigin,
  FOOTLINK_SUPPORT_EMAIL:"ops@example.invalid", FOOTLINK_PRIVACY_OWNER:"가상 운영 담당",
  FOOTLINK_PRIVACY_RETENTION:"개인정보 항목별 보관 및 파기 검토용 가상 문구",
  FOOTLINK_PRIVACY_PROCESSORS:"개인정보 수탁처 확인용 가상 문구", FOOTLINK_PRIVACY_TRANSFER:"국외 처리 확인용 가상 문구",
  NEXT_PUBLIC_FOOTLINK_AGGREGATES:"false", NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_APP_DATA_SOURCE: "supabase",
  NEXT_PUBLIC_SUPABASE_URL: apiOrigin, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local-test-placeholder",
  NEXT_PUBLIC_NAVER_MAPS_ENABLED: "true", NEXT_PUBLIC_NAVER_SEARCH_ENABLED: "true",
  NEXT_PUBLIC_NAVER_MAP_CLIENT_ID: "local-map-test", NAVER_MAP_CLIENT_SECRET: "test-address-only",
  NAVER_SEARCH_CLIENT_ID: "local-search-test", NAVER_SEARCH_CLIENT_SECRET: "test-search-only",
};
const next = "node_modules/.bin/next";
execFileSync(next, ["build"], { env, stdio:"inherit" });
let down = true;
let enrollments = 0;
let signups = 0;
let invitesOpen = false;
let inviteChecks = 0;
let enrolled = false;
let suspended = false;
let operator = false;
// Enabled only during the operator-host block. All other fixtures retain
// their own account, enrollment and profile handling.
let hostSignup = null;
const pushCalls = [];
let activeHostLink = false;
const initialRevision = "00000000-0000-4000-8000-000000000011";
let hostRevision = initialRevision, hostLimit = 5;
let shareStats = false;
const pushPublicKey = "B"+"A".repeat(86);
let pilot = false;
let invitations = false;
let reserved = 0;
const testCode = "F00D1234FACE5678";
let repayment = "unknown";
let matches = [];
let bulk=false;
let failPage=true;
let hiddenHosts = [];
const writes = [];
const reservations = [];
let reservation = "ok";
const reads = new Set(["beta_status", "beta_invites_open", "open_signup_status", "beta_profiles", "beta_hidden_hosts"]);
const id = "00000000-0000-4000-8000-000000000001";
const user = { id, is_anonymous: true, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
// Return more than the requested projection, so the ticket itself has to omit private fields.
const privateFields = {
  contact_link: "01000000009", accepted_contact_link: "01000000008", phone_number: "01000000007",
  host_note: "local-private-host-note", auth_user_id: "00000000-0000-4000-8000-000000000099",
};
const fixture = {
  id: "00000000-0000-4000-8000-000000000002", creator_profile_id: "00000000-0000-4000-8000-000000000003",
  terms_version:1, on_hold:false, mode: "solo", listing_type: "mercenary", sport_type: "futsal", futsal_format: "5vs5", position_targets: [],
  title: "로컬 수원 풋살장", region_slug: "suwon", address: "경기 수원시 영통구", lat: 37.25, lng: 127.03,
  start_at: new Date(Date.now() + 7_200_000).toISOString(), duration_minutes: 90, fee: 10000,
  remaining_slots: 2, total_slots: 2, min_group_size: 1, max_group_size: 1, skill_level: "mid",
  contact_type: "phone", venue_confirmed: true, setting: "indoor", status: "open", ...privateFields,
};
const recovery = createRecoveryFixture(appOrigin,apiOrigin,fixture);
const groupJoin = makeJoinFixture(appOrigin,apiOrigin,fixture);
const groupOps = createGroupOpsFixture(appOrigin, fixture.id, value => { reserved = value; });
const api = createServer((req, res) => {
  const path = new URL(req.url, apiOrigin).pathname;
  function reply(status, value) {
    res.writeHead(status, {
      "Content-Type": "application/json", "Access-Control-Allow-Origin": appOrigin,
      "Access-Control-Allow-Headers": req.headers["access-control-request-headers"] || "*", "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    });
    res.end(JSON.stringify(value));
  }
  if (socialFixture(req,reply,res)) return;
  if (groupJoin.handle(req,path,reply)) return;
  if (path === "/rest/v1/rpc/launch_snapshot" && operator) return reply(200,{ signals:{feedback_join:1}, signups:3,critical:0,recruiting:true,open:true,at:new Date().toISOString() });
  if (req.method === "OPTIONS") return reply(200, {});
  const rpc = path.startsWith("/rest/v1/rpc/") && path.slice("/rest/v1/rpc/".length);
  if (recovery.active && rpc !== "open_signup_status") return void recovery.handle(req,path,reply).catch(() => reply(500,{}));
  if (!["GET", "HEAD"].includes(req.method) && !reads.has(rpc)) writes.push(req.method + " " + path);
  if (rpc === "open_signup_status") return reply(200, invitations === "direct" ? groupOps.signupStatus() : "closed");
  if (bulk && path === "/rest/v1/matches") {
    const query = new URL(req.url, apiOrigin).searchParams;
    const cursor = query.get("or")?.match(/id[.]gt[.]([a-f0-9-]+)/)?.[1];
    if (cursor && failPage) { res.writeHead(400); return res.end("{}"); }
    const after = cursor ? matches.findIndex(row=>row.id===cursor)+1 : 0;
    return reply(200,matches.slice(after,after+Number(query.get("limit"))));
  }
  if (path === "/rest/v1/matches") return down ? reply(503, { message: "test outage" }) : reply(200, matches);
  if (path === "/auth/v1/signup") {
    signups++;
    return reply(200, { user, access_token: "test-local-session", refresh_token: "test-local-replacement",
      token_type: "bearer", expires_in: 3600, expires_at: Math.trunc(Date.now()/1000)+3600 });
  }
  if (hostSignup) {
    if (path === "/auth/v1/user") return reply(200,{ ...user, id:hostSignup.owner });
    if (path === "/rest/v1/profiles" && hostSignup.profile) return reply(200,[hostSignup.profile]);
    if (rpc === "operator_host_signup") {
      let body = "";
      req.on("data", chunk => { body += chunk; });
      req.on("end", () => {
        const args = JSON.parse(body);
        hostSignup.calls.push(args);
        if (!operator || suspended || hostSignup.owner !== id) return reply(200,{status:"forbidden"});
        if (hostSignup.status === "joined") {
          enrolled = true;
          hostSignup.profile = {
            id:fixture.creator_profile_id, auth_user_id:id, nickname:args.p_nickname,
            age:args.p_age, skill_level:args.p_skill, preferred_regions:["수원"],
            preferred_mode:"solo", preferred_sport:"futsal",
          };
        }
        reply(200,{status:hostSignup.status});
      });
      return;
    }
  }
  if (path === "/auth/v1/user") return reply(200, user);
  if (path === "/rest/v1/profiles") return reply(200, []);
  if (rpc === "beta_status") return reply(200, { operator, suspended, enrolled });
  if (rpc === "trust_sharing" || rpc === "match_invite_link") {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const params = JSON.parse(body);
      if (rpc === "trust_sharing") {
        if (typeof params.p_enabled === "boolean") shareStats = params.p_enabled;
        return reply(200, shareStats);
      }
      assert.equal(params.p_match, fixture.id);
      assert.equal(params.p_revision, params.p_action === "rotate" ? hostRevision : null);
      const summary = () => ({matchId: fixture.id, joined:0, capacity:hostLimit, available:12,
        revision:hostRevision, expiresAt:fixture.start_at});
      if (params.p_action === "create" || params.p_action === "rotate") {
        const rotate = params.p_action === "rotate";
        assert.equal(activeHostLink,rotate);
        assert.equal(params.p_limit,rotate ? 10 : 5);
        if (rotate) hostRevision = "00000000-0000-4000-8000-000000000012";
        hostLimit = params.p_limit;
        activeHostLink = true;
        return reply(200, { ...summary(), status:"created", token:(rotate?"b":"a").repeat(64) });
      }
      if (params.p_action === "revoke") {
        activeHostLink = false;
        return reply(200, { matchId: fixture.id, status:"revoked" });
      }
      assert.equal(params.p_action, "status");
      reply(200, activeHostLink ? { ...summary(), status:"active" } : { matchId:fixture.id, available:12, status:"inactive" });
    });
    return;
  }
  if (rpc === "push_settings") {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const params = JSON.parse(body);
      pushCalls.push(params);
      if (params.p_action === "key") return reply(200,{publicKey:pushPublicKey});
      if (params.p_action === "status") return reply(200,{subscribed:false});
      reply(400,{});
    });
    return;
  }
  if (rpc === "beta_reserve_venue") {
    let body = "";
    req.on("data", b => { body += b; });
    req.on("end", () => {
      reservations.push(JSON.parse(body));
      reply(reservation === "error" ? 400 : 200, reservation);
    });
    return;
  }
  if (rpc === "beta_venue_budget" && operator) {
    return reply(200, { search:{ready:true, day:97, month:990}, address:{ready:false,day:0,month:0} });
  }
  if (rpc === "beta_contact_retention" && operator) {
    return reply(200, { minimum_days:90, past_matches:12, past_copies:7, excluded_matches:10, eligible_matches:2, eligible_copies:1 });
  }
  if (rpc === "group_invite_control" && operator) return groupOps.handle(req,reply);
  if (operator && invitations === "direct" && ["beta_dashboard","direct_open","beta_control","launch_readiness","save_launch_checks"].includes(rpc)) {
    return groupOps.direct(rpc,req,reply);
  }
  if (rpc === "beta_control" && operator && invitations) {
    reserved++;
    return reply(200,testCode);
  }
  if (rpc === "beta_dashboard" && operator && invitations) {
    return reply(200, {
      verified_operators:2, open_critical:0, control:{seats:5,stage:5,recruiting:true,pilot:true},
      checks:Object.fromEntries(["M01",...Array.from({length:15},(_,i)=>"P"+String(i+1).padStart(2,"0"))].map(k=>[k,"모의 확인"])),
      stats:{invited:invitations==="host"?0:1,reserved}, games:[{id:fixture.id,title:"확인된 경기",start_at:fixture.start_at,remaining_slots:4}],
      cases:[],cancellations:[],refunds:[],
    });
  }
  if (rpc === "beta_dashboard" && operator) {
    return reply(200, {
      verified_operators: 1, open_critical: 0,
      control: { seats: 10, recruiting: true, stage: 10, pilot },
      checks: {}, cases: [], cancellations: [],
      stats: { invited: 6, reserved: 1, supply_ready: false },
      refunds: repayment === "refunded" ? [] : [{ id: fixture.id, title: fixture.title, nickname: "확인선수",
        start: fixture.start_at, prepaid: true, version: repayment === "pending" ? 2 : 1, refund_status: repayment }],
    });
  }
  if (rpc === "beta_resolve_refund" && operator) {
    let body = "";
    req.on("data", b => { body += b; });
    req.on("end", () => {
      const { p_request_id, p_resolution, p_version } = JSON.parse(body);
      if (p_version !== (repayment === "pending" ? 2 : 1)) return reply(400, { message: "SETTLEMENT_CHANGED" });
      if (p_request_id !== fixture.id || !["pending", "refunded"].includes(p_resolution)) return reply(400, {});
      repayment = p_resolution;
      reply(200, true);
    });
    return;
  }
  if (rpc === "beta_invites_open") {
    inviteChecks++;
    return reply(200, invitesOpen);
  }
  if (rpc === "beta_hidden_hosts") return reply(200, hiddenHosts);
  if (rpc === "beta_alerts" || rpc === "beta_venue_checks") return reply(200,[]);
  if (rpc === "beta_profiles") return reply(200, []);
  if (rpc === "beta_enroll") enrollments++;
  if (rpc) return reply(200, false);
  reply(404, {});
});
api.listen(15422, "127.0.0.1");
await once(api, "listening");
const app = spawn(process.execPath, ["--import", "./test/mock-nav-provider.mjs", next, "start","-H","127.0.0.1","-p","3100"], { env, stdio:["ignore","pipe","inherit"] });
let started = false;
app.stdout.on("data", chunk => { if (chunk.toString().includes("Ready in")) started = true; });
let browser;
try {
  for (let t=0; t<100 && app.exitCode===null && !started; t++) await wait(100);
  assert.ok(started && app.exitCode===null, "local Next app did not start");
  await checkSocial(appOrigin,apiOrigin);
  browser = await chromium.launch({ executablePath: process.env.LOCAL_CHROMIUM || undefined });
  await checkSocialBrowser(browser,appOrigin,apiOrigin);
  await groupJoin.run(browser);
  const page = await browser.newPage({ viewport: {width:375, height:812}, timezoneId:"Asia/Seoul", serviceWorkers:"block" });
  await page.route("**/*", route => [appOrigin,apiOrigin].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).origin === appOrigin) writes.push("POST app");
  });
  page.setDefaultTimeout(14000);
  const button = name => page.getByRole("button", { name, exact:true });
  const link = name => page.getByRole("link", { name, exact:true });
  const dialog = name => page.getByRole("dialog", { name, exact:true });
  async function invitation() {
    const title = "이용 안내";
    const checked = inviteChecks;
    const [result] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" &&
        new URL(response.url()).origin === appOrigin && response.request().headers()["next-action"]),
      button(title).click(),
    ]);
    if (invitesOpen === null) assert.equal(result.status(), 500);
    else assert.ok(result.ok());
    assert.ok(inviteChecks > checked, "invitation availability was not checked");
    await dialog(title).waitFor();
  }
  const ticketResponse = () => page.waitForResponse(response =>
    response.request().method() === "GET" && response.url().split("?")[0] === appOrigin + "/api/entry-ticket");
  async function entry(access, expectedMatch = matches[0]) {
    const [response] = await Promise.all([ticketResponse(), page.goto(appOrigin)]);
    assert.equal(response.status(), access ? 200 : 503);
    if (!access) {
      await button("다시 불러오기").waitFor();
      assert.equal(await button("예시 경기 둘러보기").count(), 0);
      assert.doesNotMatch(await page.locator("body").innerText(), /모집 중 0건|미리보기용|예시 경기|체험용/);
      return;
    }
    assert.match(response.headers()["cache-control"], /private.*no-store/);
    const ticket = await response.json();
    assert.equal(ticket.access, access);
    assert.equal(ticket.match?.id ?? null, expectedMatch?.id ?? null);
    return ticket;
  }
  async function destination(name, path) {
    const target = link(name);
    await target.waitFor();
    const url = new URL(await target.getAttribute("href"), appOrigin);
    assert.equal(url.origin, appOrigin);
    assert.equal(url.pathname, path);
    return target;
  }
  async function venue(status, query="가상 구장", kind="search") {
    const r = await page.request.post(appOrigin + "/api/venues", {
      headers:{origin:appOrigin}, data:{kind,query},
    });
    assert.equal(r.status(), status, "venue " + kind + " " + await r.text());
    assert.match(r.headers()["cache-control"], /no-store/);
    assert.doesNotMatch(await r.text(), /test-(search|address)-only/);
    return r.json();
  }
  await venue(401);
  await entry();
  await link("경기 찾기").click();
  await page.getByText("경기 목록을 불러오지 못했어요").filter({visible:true}).waitFor();
  assert.equal(await page.getByText(/모집 중 0건|미리보기용/).count(), 0);
  down = false;
  await page.getByRole("button", { name:"다시 시도" }).click();
  await page.getByText("모집 중 0건").filter({visible:true}).waitFor();
  // A previously successful empty response must not mask a subsequent outage.
  down = true;
  await page.reload();
  await page.getByText("경기 목록을 불러오지 못했어요").filter({visible:true}).waitFor();
  assert.equal(await page.getByText(/모집 중 0건|미리보기용/).count(), 0);
  down = false;
  await page.getByRole("button", { name:"다시 시도" }).click();
  await page.getByText("모집 중 0건").filter({visible:true}).waitFor();
  console.log("PASS repeated outage, retry and empty response, including a warm browser");

  const preview = "예시 경기 둘러보기";
  const sample = dialog(preview);
  async function trialRound(exitLabel) {
    await page.waitForLoadState("networkidle");
    const before = writes.length;
    const choose = name => sample.getByRole("button", { name, exact:true }).click();
    const card = sample.getByRole("region", { name:"예시 경기 정보" });
    await button(preview).click();
    await card.getByText("2자리 남음", { exact:true }).waitFor();
    await choose("선수로 참가 신청하기");
    await choose("모집자로 신청 보기");
    await card.getByText("2자리 남음", { exact:true }).waitFor();
    await choose("참가 확정");
    await choose("선수로 결과 확인");
    await card.getByText("1자리 남음", { exact:true }).waitFor();
    await choose("참가 취소 요청");
    await choose("모집자로 취소 요청 보기");
    await card.getByText("1자리 남음", { exact:true }).waitFor();
    await choose("참가 취소 승인");
    await card.getByText("2자리 남음", { exact:true }).waitFor();
    await choose(exitLabel);
    await sample.waitFor({ state:"hidden" });
    assert.deepEqual(writes.slice(before), [], "trial must not send account, match, request or activity writes");
    assert.equal(signups, 0);
    assert.equal(enrollments, 0);
  }
  await destination("용병 모집하기", "/create");
  assert.equal(await page.locator('a[href^="/signup"],form[action="/auth/start"]').count(), 0);
  assert.doesNotMatch(await page.locator("main").innerText(), /신규 초대|회원가입|카카오로 계속하기/);
  await trialRound("경기 목록으로 돌아가기");
  await page.getByText("모집 중 0건").filter({visible:true}).waitFor();
  console.log("PASS local application, confirmation and cancellation from an empty connected feed");

  down = true;
  await entry();
  down = false;
  const [recovered] = await Promise.all([ticketResponse(), button("다시 불러오기").click()]);
  assert.equal(recovered.status(), 200);
  assert.equal((await recovered.json()).match, null);
  await button(preview).waitFor();
  await page.getByText("7일 내 모집 중인 경기가 없어요.", {exact:true}).waitFor();
  await page.getByText("신청도 모집도 직접 체험해 보세요", {exact:true}).waitFor();
  async function guestEntry() {
    await destination("용병 모집하기", "/create");
    await destination("로그인", "/account");
    assert.equal(await page.locator('a[href^="/signup"],form[action="/auth/start"]').count(), 0);
    assert.doesNotMatch(await page.locator("main").innerText(), /가입|초대|카카오로 계속하기/);
  }
  await destination("경기 찾기", "/home");
  await guestEntry();
  await page.waitForLoadState("networkidle");
  const baseline = writes.length;
  await button(preview).click();
  await sample.waitFor();
  assert.match(await sample.innerText(), /체험용/);
  const nextStep = sample.getByRole("button", { name:"다음 단계", exact:true });
  await nextStep.click();
  await nextStep.click();
  await sample.getByRole("button", { name:"모집", exact:true }).click();
  await sample.getByRole("button", { name:"첫 화면으로 돌아가기", exact:true }).click();
  await sample.waitFor({ state:"hidden" });
  await page.waitForLoadState("networkidle");
  assert.deepEqual(writes.slice(baseline), [], "preview must not issue account, match, request or activity writes");
  assert.equal(signups, 0);
  assert.equal(enrollments, 0);
  await trialRound("첫 화면으로 돌아가기");
  console.log("PASS local guest trial with invitations closed, no signups and no writes");
  await invitation();
  await dialog("이용 안내").getByText(/지금은 신규 초대를 받지 않아요/).waitFor();
  assert.equal(await link("초대 코드 입력").count(), 0);
  await page.goto(appOrigin + "/create");
  await page.getByText("지금은 신규 가입을 받지 않아요. 기존 회원은 계속 이용할 수 있어요.", {exact:true}).first().waitFor();
  assert.equal(await page.getByLabel("초대 코드", { exact:true }).count(), 0);
  assert.equal(signups, 0);
  assert.equal(enrollments, 0);
  console.log("PASS entry retry, read-only preview and closed invitations");

  await page.goto(appOrigin + "/");
  await link("문의하기").click();
  await page.waitForURL(appOrigin + "/privacy#rights");
  for (const path of ["/privacy#rights", "/account", "/safety"]) {
    if (!page.url().endsWith(path)) await page.goto(appOrigin + path);
    const contact = page.getByRole("link",{name:env.FOOTLINK_SUPPORT_EMAIL,exact:true}).filter({visible:true});
    await contact.waitFor();
    assert.equal(await contact.getAttribute("href"), "mailto:" + env.FOOTLINK_SUPPORT_EMAIL);
    assert.equal(await page.getByText(/외부 문의 이메일이 아직/).count(),0);
  }
  assert.equal(signups,0);
  assert.equal(enrollments,0);
  console.log("PASS guest help from landing, privacy, account and safety with plain mailto and no signup");

  matches = [fixture];
  const ticket = await entry("guest");
  assert.equal(ticket.match.title, fixture.title);
  await destination("이 경기 보기", "/match/" + fixture.id);
  await destination("전체 경기 보기", "/home");
  await guestEntry();
  const html = await page.content();
  for (const field of Object.values(privateFields)) {
    assert.ok(!JSON.stringify(ticket).includes(field), "entry API leaked a private field");
    assert.ok(!html.includes(field), "entry page leaked a private field");
  }
  console.log("PASS guest match links and private-field isolation in ticket JSON and HTML");
  // Inspect the server HTML available without JavaScript to a chat link crawler.
  async function chatCard(row, userAgent = "KakaoTalk-scrap/1.0") {
    matches = [row];
    const response = await page.request.get(appOrigin + "/match/" + row.id, {
      headers: { "User-Agent": userAgent },
    });
    assert.equal(response.status(), 200);
    const head = (await response.text()).split("</head>")[0];
    const field = name => head.match(new RegExp('<meta property="og:' + name + '" content="([^"]+)"'))?.[1];
    assert.equal(field("image"), "https://footlink-gray.vercel.app/motion/share-1200x600.png");
    assert.equal(field("image:width"), "1200");
    assert.equal(field("image:height"), "600");
    const summary = field("title") + " " + field("description");
    for (const value of Object.values(privateFields)) assert.ok(!summary.includes(value));
    assert.ok(!summary.includes(row.creator_profile_id) && !summary.includes(row.address));
    return summary;
  }
  const originalCard = await chatCard(fixture);
  const inSeoul = options => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", ...options }).format(Date.parse(fixture.start_at));
  const date = inSeoul({month:"numeric", day:"numeric", weekday:"short"});
  const time = inSeoul({hour:"2-digit", minute:"2-digit", hour12:false});
  assert.ok(originalCard.startsWith(date+" "+time+" · "+fixture.title));
  assert.ok(!originalCard.includes("#invite="));
  assert.ok(originalCard.includes(fixture.title) && originalCard.includes("10,000원"));
  const daumCard = await chatCard(fixture, "Daum/4.1 (compatible; Daumoa/4.0; +http://tab.search.daum.net/aboutWebSearch.html)");
  assert.equal(daumCard, originalCard, "Daumoa must receive the same public card in the initial head as KakaoTalk");
  const second = { ...fixture, id: "00000000-0000-4000-8000-000000000052", title: "서수원 연습장", fee:0,
    start_at: new Date(Date.parse(fixture.start_at) + 86400000).toISOString() };
  const secondCard = await chatCard(second);
  assert.ok(secondCard.includes(second.title) && secondCard.includes("무료"));
  assert.notEqual(secondCard.split(" · ")[0], originalCard.split(" · ")[0]);
  const heldCard = await chatCard({ ...fixture, on_hold: true });
  assert.ok(!heldCard.includes(fixture.title) && heldCard.includes("경기 모집 상태"));
  matches = [fixture];
  console.log("PASS non-JS KakaoTalk and Daumoa preview heads, distinct listings and generic hold fallback");


  await page.goto(appOrigin+"/ops");
  await page.getByText(/운영자만 볼 수 있어요/).filter({visible:true}).waitFor();
  assert.equal(await page.getByText(/출시 확인표/).count(), 0);
  matches = [];
  invitesOpen = null; // a malformed reply or missing migration must not offer a code form
  await entry("guest");
  await invitation();
  await button("다시 확인하기").waitFor();
  assert.equal(await link("초대 코드 입력").count(), 0);
  invitesOpen = true;
  await button("다시 확인하기").click();
  await (await destination("초대 코드 입력", "/create")).click();
  await page.getByRole("link", { name: "홈으로 돌아가기" }).waitFor();
  async function fillInvite() {
    await page.getByLabel("초대 코드", { exact:true }).fill("LOCALTEST0000000");
    await page.locator("[name=adult]").check();
    await page.locator("[name=consent]").check();
    await page.locator("[name=sharing]").check();
  }
  await fillInvite();
  assert.equal(await link("운영자 도구 열기").count(), 0);
  invitesOpen = false;
  await button("초대 확인하고 계속하기").click();
  await page.getByText("지금은 신규 가입을 받지 않아요. 기존 회원은 계속 이용할 수 있어요.", {exact:true}).filter({visible:true}).waitFor();
  assert.equal(signups, 0);
  assert.equal(enrollments, 0);
  invitesOpen = true;
  await page.reload();
  await fillInvite();
  console.log("PASS malformed invitation status, retry, and closing before submission");
  assert.equal(signups, 0);
  await page.getByRole("button",{ name:"초대 확인하고 계속하기" }).click();
  await page.getByText(/초대 코드가 유효하지/).filter({visible:true}).waitFor();
  assert.equal(signups, 1);
  assert.equal(enrollments, 1);
  assert.equal(await page.getByRole("button",{ name:"용병 모집하기" }).count(),0);
  console.log("PASS signed-out operator denial, consent, cookie round trip and invalid code denial");
  await entry("guest");
  await button(preview).waitFor();
  await guestEntry();
  await venue(403);
  const pushUrl = appOrigin+"/api/web-push";
  assert.equal((await page.request.get(pushUrl)).status(),401);
  enrolled = true;
  Object.assign(user,{is_anonymous:false,email:"local@example.invalid",email_confirmed_at:new Date().toISOString()});
  {
    // The endpoint is only a value in a loopback status lookup. No push
    // subscription is created and no delivery request is sent.
    const keys = {p256dh:"B"+"C".repeat(86),auth:"D".repeat(22)};
    const subscription = {endpoint:"https://web.push.apple.com/local-test-device",keys};
    const key = await page.request.get(pushUrl);
    assert.equal(key.status(),200);
    assert.match(key.headers()["cache-control"],/private.*no-store/);
    assert.deepEqual(await key.json(),{publicKey:pushPublicKey});
    const statusFor = (origin,device) => page.request.post(pushUrl,{
      headers:{origin},data:{action:"status",subscription:device},
    });
    assert.equal((await statusFor("https://foreign.invalid",subscription)).status(),403);
    assert.equal((await statusFor(appOrigin,{endpoint:"https://foreign.invalid/device",keys})).status(),400);
    assert.equal((await statusFor(appOrigin,{...subscription,keys:{}})).status(),400);
    const status = await statusFor(appOrigin,subscription);
    assert.equal(status.status(),200);
    assert.deepEqual(await status.json(),{ok:true,subscribed:false});
    assert.deepEqual(pushCalls,[
      {p_action:"key",p_endpoint:null,p_key:null,p_auth:null},
      {p_action:"status",p_endpoint:subscription.endpoint,p_key:keys.p256dh,p_auth:keys.auth},
    ]);
    console.log("PASS push key and device status, anonymous denial, origin and subscription validation without sending");
  }
  assert.deepEqual(reservations, []);
  const search = await venue(200);
  assert.equal(search.places[0].lat, 37.27);
  assert.equal(search.places[0].lng, 127.01);
  const geo = await venue(200, "수원시 영통구 예시로 23", "address");
  assert.equal(geo.places[0].lng, 127.02);
  await venue(429, "한도");
  assert.deepEqual(reservations, [{p_kind:"search"}, {p_kind:"address"}, {p_kind:"search"}]);
  for (const [decision, status] of [["limit",429],["forbidden",403],["error",503],["malformed",503]]) {
    reservation = decision;
    await venue(status);
  }
  assert.equal(reservations.length, 7);
  reservation = "ok";
  console.log("PASS venue endpoint, independent provider quotas, no search text in counters, fail closed and quota fallback");
  await entry("member");
  await destination("용병 모집하기", "/create");
  assert.equal(signups, 1);
  assert.equal(enrollments, 1);
  console.log("PASS authenticated non-member and member empty-ticket actions");

  // Keep the same session and match feed. Only the member's block list changes.
  matches = [fixture];
  await entry("member");
  await destination("이 경기 보기", "/match/" + fixture.id);
  hiddenHosts = [fixture.creator_profile_id];
  const filtered = await entry("member", null);
  assert.equal(filtered.match, null);
  await destination("용병 모집하기", "/create");
  assert.equal(await link("이 경기 보기").count(), 0);
  const filteredHtml = await page.content();
  for (const marker of [fixture.id, fixture.title, fixture.creator_profile_id]) {
    assert.ok(!JSON.stringify(filtered).includes(marker), "blocked host leaked into ticket JSON");
    assert.ok(!filteredHtml.includes(marker), "blocked host leaked into entry HTML");
  }
  hiddenHosts = [];
  const restored = await entry("member");
  assert.equal(restored.match.title, fixture.title);
  await destination("이 경기 보기", "/match/" + fixture.id);
  console.log("PASS blocked host removed from entry API and HTML, restored on unblock");
  matches = [];
  suspended = true;
  await venue(403);
  await entry("suspended");
  await destination("계정 상태 확인", "/account");
  assert.equal(await link("용병 모집하기").count(), 0);
  assert.equal(await button("이용 안내").count(), 0);
  console.log("PASS suspended user has an account path and no invitation or create link");

  suspended = false;
  // Intercept only the browser's activity endpoint. Keep the operator, invitation
  // and match fixture traffic above on the Next server and loopback API.
  const empty = {
    currentProfileId: fixture.creator_profile_id, profiles: [], participationRequests: [],
    notifications: [], regions: [], matches: [],
  };
  let activity = empty;
  let pulls = 0;
  await page.route(appOrigin + "/api/activity-snapshot**", route => {
    pulls++;
    return route.fulfill({ json: activity });
  });
  await page.goto(appOrigin + "/activity?tab=listings");
  await page.getByText("모집 중인 경기가 없어요").filter({visible:true}).waitFor();
  activity = { ...empty, matches: [{ ...fixture, note: "", created_at: new Date().toISOString() }] };
  await button("새로고침").click();
  await page.getByRole("article").filter({ hasText: fixture.title }).waitFor();
  await button("초대 링크 공유").click();
  const capacity = page.getByRole("combobox", {name:"신규 가입 인원"});
  assert.equal(await capacity.inputValue(), "5");
  await button("가입 링크 만들기").click();
  const urlField = page.getByLabel("경기 가입 링크", {exact:true});
  await urlField.waitFor();
  assert.equal(await urlField.inputValue(), appOrigin + "/match/"+fixture.id+"#invite=" + "a".repeat(64));
  await button("초대창 닫기").click();
  await urlField.waitFor({state:"detached"});
  assert.ok(!await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]).includes("a".repeat(64))));
  await button("초대 링크 공유").click();
  await button("가입 링크 재발급").waitFor();
  await capacity.selectOption("10");
  page.once("dialog", async dialog => {
    assert.equal(dialog.message(), "이전 링크는 즉시 만료돼요. 남은 가입 예약을 해제하고 새로 10명을 예약할까요?");
    await dialog.dismiss();
  });
  await button("가입 링크 재발급").click();
  assert.equal(hostRevision, initialRevision);
  assert.equal(await urlField.count(), 0);
  page.once("dialog", dialog => dialog.accept());
  await button("가입 링크 재발급").click();
  assert.equal(await urlField.inputValue(),appOrigin+"/match/"+fixture.id+"#invite="+"b".repeat(64));
  assert.notEqual(hostRevision, initialRevision);
  assert.equal(hostLimit, 10);
  page.once("dialog", dialog => dialog.accept());
  await button("가입 링크 중지").click();
  await page.getByText("이 경기의 가입 링크를 중지했어요.").waitFor();
  assert.equal(activeHostLink,false);
  await button("초대창 닫기").click();
  console.log("PASS host links issued on demand, hidden on dismissal, revoked on confirmed request");
  activity = empty;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByText("모집 중인 경기가 없어요").filter({visible:true}).waitFor();
  assert.ok(pulls >= 3);
  console.log("PASS activity manual refresh and reconnect replace the open host list");

  operator = true;
  // Existing memberships survive a role change. New operator accounts never
  // see a code form, even when the invitation window is open to participants.
  await page.goto(appOrigin + "/create");
  await page.getByLabel("경기 시작 시간 선택").waitFor();
  enrolled = false;
  const checksBeforeOperator = inviteChecks;
  for (const path of ["/create", "/profile"]) {
    await page.goto(appOrigin + path);
    await page.getByText(/운영자 계정은 초대 코드를 사용할 수 없어요/).waitFor();
    assert.equal(await page.locator("[name=invite]").count(), 0);
    await destination("내 계정 관리", "/account");
    await destination("운영자 도구 열기", "/ops");
  }
  assert.equal(inviteChecks, checksBeforeOperator);
  assert.equal(enrollments, 1);
  assert.equal(signups, 1);
  pilot = true;
  await link("운영자 도구 열기").click();
  await page.getByText("초대 관리", { exact: true }).filter({visible:true}).click();
  await page.getByText(/첫 코드는 운영을 맡지 않은 모집자 한 명에게 보내세요/).waitFor();
  console.log("PASS operator invitation guard, dedicated first host, existing membership and operator access");
  pilot = false;
  {
    const before = { invitesOpen, enrolled, operator, suspended };
    invitesOpen = false;
    hostSignup = { owner:id, profile:null, calls:[], status:"capacity" };
    const submit = button("모집자 프로필 등록하고 경기 만들기");
    for (const denied of ["participant","suspended"]) {
      operator = denied === "suspended";
      suspended = denied === "suspended";
      await page.goto(appOrigin+"/ops/host");
      await page.getByText(/운영자로 로그인한 뒤 등록/).filter({visible:true}).waitFor();
      assert.equal(await submit.count(),0);
      await page.goto(appOrigin+"/ops/practice");
      await page.getByText(/운영자만 볼 수 있어요/).filter({visible:true}).waitFor();
      assert.equal(await button("가상 경기 등록").count(),0);
    }
    operator = true;
    suspended = false;
    await page.goto(appOrigin+"/ops");
    await destination("모집자 프로필 등록","/ops/host");
    await (await destination("가상 경기 연습하기","/ops/practice")).click();
    await button("가상 경기 등록").waitFor();
    const prior = writes.length;
    await button("가상 경기 등록").click();
    const role = name => page.getByRole("group",{name:"가상 역할 선택"})
      .getByRole("button",{name:new RegExp("^"+name)});
    await role("초록별").click();
    await button("참여 요청 보내기").click();
    await page.getByText("모집자 연락처 비공개",{exact:true}).filter({visible:true}).waitFor();
    await role("모집자").click();
    await button("참가 확정").click();
    await role("초록별").click();
    await page.getByText("모집자 연락처 공개",{exact:true}).filter({visible:true}).waitFor();
    await button("참가 취소 요청").click();
    await role("모집자").click();
    await button("참가 취소 승인").click();
    await role("초록별").click();
    await page.getByText("모집자 연락처 비공개",{exact:true}).filter({visible:true}).waitFor();
    await page.reload();
    await button("가상 경기 등록").waitFor();
    assert.deepEqual(writes.slice(prior).filter(write =>
      /operator_host_signup|beta_publish|apply_to_match|confirm_match_request|cancel_match_request_confirmation|beta_enroll|beta_control|save_launch_checks|direct_open/.test(write)),[]);
    assert.deepEqual(hostSignup.calls,[]);
    assert.equal(enrolled,false);
    console.log("PASS operator-only practice, isolated application, confirmation, contact visibility and cancellation");

    await page.goto(appOrigin+"/create");
    await (await destination("모집자 프로필 등록","/ops/host")).click();
    await page.getByRole("heading",{name:"모집자 프로필 등록"}).waitFor();
    await page.getByText(/정원 100명 중 한 자리/).filter({visible:true}).waitFor();
    assert.equal(await page.locator("[name=invite]").count(),0);
    assert.equal(await page.locator("input:checked").count(),0);
    await page.getByPlaceholder("앱에서 보일 이름").filter({visible:true}).fill("  겸임총무  ");
    await button("30대").click();
    await button("중급").click();
    await submit.click();
    assert.deepEqual(hostSignup.calls,[]);
    for (const name of ["adult","consent","sharing"]) await page.locator("[name="+name+"]").filter({visible:true}).check();
    // A different authenticated operator must not submit a stale form on
    // behalf of its original owner. The action must reject before any RPC.
    hostSignup.owner = fixture.creator_profile_id;
    await submit.click();
    await page.getByText(/현재 계정은 모집자로 등록할 수 없어요/).filter({visible:true}).waitFor();
    assert.deepEqual(hostSignup.calls,[]);
    hostSignup.owner = id;
    await submit.click();
    await page.getByText(/정원이 가득 찼어요/).filter({visible:true}).waitFor();
    assert.equal(enrolled,false);
    const expected = {p_adult:true,p_consent_version:"2027-01-01.v2",p_consent:true,p_sharing:true,
      p_nickname:"겸임총무",p_age:30,p_skill:"mid"};
    assert.deepEqual(hostSignup.calls,[expected]);
    hostSignup.status = "joined";
    await submit.click();
    await page.waitForURL(appOrigin+"/create");
    await page.getByLabel("경기 시작 시간 선택").waitFor();
    assert.deepEqual(hostSignup.calls,[expected,expected]);
    assert.equal(hostSignup.profile.auth_user_id,id);
    await page.goto(appOrigin+"/ops/host");
    await page.waitForURL(appOrigin+"/create");
    await page.goto(appOrigin+"/ops");
    await destination("실제 경기 등록하기","/create");
    assert.equal(await link("모집자 프로필 등록").count(),0);
    assert.equal(inviteChecks,checksBeforeOperator);
    assert.equal(signups,1);
    assert.equal(enrollments,1);
    assert.equal(invitesOpen,false);
    hostSignup = null;
    ({invitesOpen,enrolled,operator,suspended} = before);
    console.log("PASS operator host opt-in, stale owner guard, capacity error, same-account profile and closed invitations");
  }
  enrolled = true;
  await page.goto(appOrigin + "/ops");
  await page.getByText("초대 보류 · 경기 부족").filter({visible:true}).waitFor();
  assert.equal(await page.getByRole("region", {name:"신규 가입 관리"}).count(), 0);
  assert.equal(await button("가입 열기").count(), 0);
  await page.getByText("모든 신규 초대 중지", { exact:true }).filter({visible:true}).click();
  await button("신규 초대 중지").waitFor();
  await page.getByText("이메일 인증 계정 1개 · 최소 2개").filter({visible:true}).waitFor();
  await page.getByText("필수 증빙 0 / 19").filter({visible:true}).waitFor();
  await page.getByText("구장 검색 한도").filter({visible:true}).click();
  await page.getByText("오늘 3회 · 이번 달 10회").filter({visible:true}).waitFor();
  await page.getByText("설정 대기 · 호출 중지").filter({visible:true}).waitFor();
  await page.getByText("지난 경기 연락처 보관 현황").filter({visible:true}).click();
  await page.getByText("정리 검토 가능 2경기 · 사본 1건").filter({visible:true}).waitFor();
  assert.equal(await page.getByRole("button", {name: /연락처 삭제/}).count(), 0);
  console.log("PASS live operator counts, stage prerequisites and read-only retention summary");
  await page.getByText("초대 관리", { exact: true }).filter({visible:true}).click();
  assert.equal(await button("초대 코드 1개 발급").isDisabled(), true);
  assert.equal(await page.getByRole("combobox").locator("option[value='5']").evaluate(option => option.disabled), true);
  for (const choice of ["pending", "refunded"]) {
    const row = page.locator("details").filter({ hasText: "확인선수", visible: true });
    if (!await row.evaluate(el => el.open)) await row.locator("summary").click();
    await row.locator("select").selectOption(choice);
    await row.getByRole("checkbox").check();
    await row.getByRole("button", { name: "환불 상태 저장" }).click();
    await page.getByRole("status").filter({ hasText: "환불 상태를 저장" }).waitFor();
    if (choice === "pending") await row.getByText(/환불 전 · 확인선수/).filter({visible:true}).waitFor();
    else await row.waitFor({ state: "detached" });
    assert.equal(repayment, choice);
  }
  console.log("PASS invite availability and immediate refund updates including removal of the completed row");

  for (const kind of ["host","player"]) {
    invitations=kind;
    reserved=0;
    await page.goto(appOrigin + "/ops");
    await page.getByText("초대 관리", { exact: true }).filter({visible:true}).click();
    const issue = button("초대 코드 1개 발급");
    const form = page.locator("form").filter({has:issue});
    if (kind==="player") await form.locator("select").selectOption(fixture.id);
    await form.getByRole("checkbox").check();
    await issue.click();
    const note = page.getByLabel("한 명에게 보낼 초대장");
    await note.waitFor();
    const body = await note.inputValue();
    assert.equal(body.split("\n")[1],appOrigin+(kind==="host"?"/create":"/match/"+fixture.id));
    assert.equal(body.split(testCode).length,2);
    assert.equal(reserved,1);
    assert.ok(!page.url().includes(testCode));
    assert.ok(!await page.evaluate(code=>JSON.stringify([localStorage,sessionStorage]).includes(code),testCode));
    await button("전달 완료 · 코드 닫기").click();
    await note.waitFor({state:"detached"});
    assert.equal(await issue.isDisabled(),kind==="host");
  }
  invitations = "player";
  reserved = 0;
  await groupOps.exercise(page);
  const pulse = page.getByRole("region",{name:"출시 현황"});
  await pulse.getByText(/사용자가 불편을 알렸어요/).waitFor();
  await pulse.getByText(/불편 신고 · 초대 1건/).waitFor();
  await pulse.getByRole("button",{name:"지금 확인"}).click();
  console.log("PASS operator monitor shows verified totals and manual feedback with automatic visitor counts disabled");
  invitations = "direct";
  await groupOps.launch(page);
  invitations=false;
  console.log("PASS private host and player invitations, no code in URL or storage, one host at a time");
  operator=false;
  bulk=true;
  matches=Array.from({length:500},(_,i)=>({...fixture,title:"연습 경기 "+i,id:"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0")}));
  const invalid = await page.request.get(appOrigin+"/api/feed-page?cursor=invalid");
  assert.equal(invalid.status(),400);
  await page.route(appOrigin+"/api/feed-page**",async route=>{await wait(350);await route.continue();});
  await page.goto(appOrigin+"/home");
  await page.getByText("모집 중 100건 이상").filter({visible:true}).waitFor();
  await page.getByRole("button",{name:"나머지 다시 불러오기"}).waitFor();
  failPage=false;
  const afterRetry=page.waitForResponse(r=>r.url().includes("/api/feed-page?cursor="));
  await button("나머지 다시 불러오기").click();
  const result=await afterRetry;
  assert.equal(result.status(),200);
  assert.match(result.headers()["cache-control"],/private.*no-store/);
  const payload=await result.text();
  for (const value of Object.values(privateFields)) assert.ok(!payload.includes(value));
  await page.getByText("모집 중 500건",{exact:true}).filter({visible:true}).waitFor();
  assert.equal(await page.getByRole("article").count(),24);
  console.log("PASS 500 simultaneous kickoffs, first group before delayed continuation, private projection, retry and complete deduplication");
  await recovery.exercise(browser);
} finally {
  await browser?.close();
  app.kill();
  api.closeAllConnections();
  api.close();
}

// Same loopback build, separate server config as used for the single-provider launch.
// Verify that adding the Kakao setting alone cannot make an incomplete policy live.
for (const ready of [false, true]) {
  const origin = "http://127.0.0.1:3102";
  const isolated = spawn(process.execPath,[next,"start","-H","127.0.0.1","-p","3102"],{
    stdio:["ignore","pipe","inherit"],
    env:{...env, FOOTLINK_OAUTH_PROVIDERS:"kakao",FOOTLINK_OAUTH_ORIGIN:origin,
      FOOTLINK_EMAIL_LOGIN:"",FOOTLINK_EMAIL_OPT_IN:"",
      FOOTLINK_PRIVACY_OWNER:ready ? env.FOOTLINK_PRIVACY_OWNER : ""},
  });
  let live = false;
  isolated.stdout.on("data",chunk=>{if(chunk.toString().includes("Ready in")) live=true;});
  try {
    for(let i=0;i<100 && isolated.exitCode===null && !live;i++) await wait(100);
    assert.ok(live && isolated.exitCode===null);
    const response=await fetch(origin+"/account");
    assert.equal(response.status,200);
    const html=await response.text();
    assert.equal(html.includes("카카오로 계속하기"),ready);
    assert.ok(!html.includes("인증번호 받기"));
    assert.ok(!html.includes("이메일로 다시 로그인"));
    assert.equal(html.includes("카카오 로그인을 준비하고 있어요"),!ready);
    assert.ok(html.includes('href="/privacy"'));
    if (!ready) {
      assert.ok(html.includes("경기 둘러보기"));
      const start = await fetch(origin+"/auth/start", {
        method:"POST",body:new URLSearchParams({provider:"kakao",returnTo:"/join"}),
        headers:{origin},redirect:"manual",
      });
      assert.equal(start.status,303);
      assert.equal(start.headers.get("location"),origin+"/join?social=failed#");
      assert.equal(start.headers.getSetCookie().length,0);
    }
    const notice=await (await fetch(origin+"/privacy")).text();
    assert.equal(notice.includes("가상 운영 담당"),ready);
    assert.ok(!notice.includes("Resend"));
    // Feed real server-rendered HTML through the watch without any external requests.
    const logs = [];
    const failures = await probe(async url => {
      switch (new URL(url).pathname) {
        case "/account": return new Response(html);
        case "/privacy": return new Response(notice);
        case "/join": return fetch(origin+"/join");
        case "/api/entry-ticket": return Response.json({access:"guest",invitesOpen:false,match:null,asOf:Date.now()});
        default: throw Error("unexpected route");
      }
    }, {startup:true, log:(...args)=>logs.push(args.join(" "))});
    assert.deepEqual(failures,[]);
    assert.match(logs[0],ready ? /개인정보 안내 게시 · 카카오 버튼 있음/ : /개인정보 안내 준비 중 · 카카오 버튼 없음/);
    assert.match(logs[1],/신규 초대 닫힘/);
    assert.doesNotMatch(logs.join(" "),/example.invalid|가상 운영 담당/);
    console.log("PASS Kakao-only account and public notice with disclosure",ready ? "complete" : "incomplete");
  } finally {
    if (isolated.exitCode===null) {
      const closed=once(isolated,"exit");
      isolated.kill();
      await closed;
    }
  }
}
