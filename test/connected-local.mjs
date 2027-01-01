// An isolated build of the connected UI with loopback-only synthetic HTTP responses.
// Never try the enrollment scenario unless the app under test was just built here.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
const appOrigin = "http://127.0.0.1:3100";
const apiOrigin = "http://127.0.0.1:51422";
const env = {
  ...process.env, NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_APP_DATA_SOURCE: "supabase",
  NEXT_PUBLIC_SUPABASE_URL: apiOrigin, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local-test-placeholder",
  NEXT_PUBLIC_KAKAO_MAP_APP_KEY: "",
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
let matches = [];
let hiddenHosts = [];
const writes = [];
const reads = new Set(["beta_status", "beta_invites_open", "beta_profiles", "beta_hidden_hosts"]);
const id = "00000000-0000-4000-8000-000000000001";
const user = { id, is_anonymous: true, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
// Return more than the requested projection, so the ticket itself has to omit private fields.
const privateFields = {
  contact_link: "01000000009", accepted_contact_link: "01000000008", phone_number: "01000000007",
  host_note: "local-private-host-note", auth_user_id: "00000000-0000-4000-8000-000000000099",
};
const fixture = {
  id: "00000000-0000-4000-8000-000000000002", creator_profile_id: "00000000-0000-4000-8000-000000000003",
  mode: "solo", listing_type: "mercenary", sport_type: "futsal", futsal_format: "5vs5", position_targets: [],
  title: "로컬 수원 풋살장", region_slug: "suwon", address: "경기 수원시 영통구", lat: 37.25, lng: 127.03,
  start_at: new Date(Date.now() + 7_200_000).toISOString(), duration_minutes: 90, fee: 10000,
  remaining_slots: 2, total_slots: 2, min_group_size: 1, max_group_size: 1, skill_level: "mid",
  contact_type: "phone", venue_confirmed: true, setting: "indoor", status: "open", ...privateFields,
};
const api = createServer((req, res) => {
  const path = new URL(req.url, apiOrigin).pathname;
  function reply(status, value) {
    res.writeHead(status, {
      "Content-Type": "application/json", "Access-Control-Allow-Origin": appOrigin,
      "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    });
    res.end(JSON.stringify(value));
  }
  if (req.method === "OPTIONS") return reply(200, {});
  const rpc = path.startsWith("/rest/v1/rpc/") && path.slice("/rest/v1/rpc/".length);
  if (!["GET", "HEAD"].includes(req.method) && !reads.has(rpc)) writes.push(req.method + " " + path);
  if (path === "/rest/v1/matches") return down ? reply(503, { message: "test outage" }) : reply(200, matches);
  if (path === "/auth/v1/signup") {
    signups++;
    return reply(200, { user, access_token: "test-local-session", refresh_token: "test-local-replacement",
      token_type: "bearer", expires_in: 3600, expires_at: Math.trunc(Date.now()/1000)+3600 });
  }
  if (path === "/auth/v1/user") return reply(200, user);
  if (path === "/rest/v1/profiles") return reply(200, []);
  if (rpc === "beta_status") return reply(200, { operator:false, suspended, enrolled });
  if (rpc === "beta_invites_open") {
    inviteChecks++;
    return reply(200, invitesOpen);
  }
  if (rpc === "beta_hidden_hosts") return reply(200, hiddenHosts);
  if (rpc === "beta_profiles") return reply(200, []);
  if (rpc === "beta_enroll") enrollments++;
  if (rpc) return reply(200, false);
  reply(404, {});
});
api.listen(51422, "127.0.0.1");
await once(api, "listening");
const app = spawn(next, ["start","-H","127.0.0.1","-p","3100"], { env, stdio:["ignore","pipe","inherit"] });
let started = false;
app.stdout.on("data", chunk => { if (chunk.toString().includes("Ready in")) started = true; });
let browser;
try {
  for (let t=0; t<100 && app.exitCode===null && !started; t++) await wait(100);
  assert.ok(started && app.exitCode===null, "local Next app did not start");
  browser = await chromium.launch({ executablePath: process.env.LOCAL_CHROMIUM || undefined });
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
    const title = "초대 베타 안내";
    const checked = inviteChecks;
    const [result] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" &&
        new URL(response.url()).origin === appOrigin && response.request().headers()["next-action"]),
      button(title).click(),
    ]);
    if (invitesOpen === null) assert.equal(result.status(), 500);
    else assert.ok(result.ok());
    await result.finished();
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
  await entry();
  await link("경기 찾기").click();
  await page.getByText("경기 목록을 불러오지 못했어요").waitFor();
  assert.equal(await page.getByText(/모집 중 0건|미리보기용/).count(), 0);
  down = false;
  await page.getByRole("button", { name:"다시 시도" }).click();
  await page.getByText("모집 중 0건").waitFor();
  // A previously successful empty response must not mask a subsequent outage.
  down = true;
  await page.reload();
  await page.getByText("경기 목록을 불러오지 못했어요").waitFor();
  assert.equal(await page.getByText(/모집 중 0건|미리보기용/).count(), 0);
  down = false;
  await page.getByRole("button", { name:"다시 시도" }).click();
  await page.getByText("모집 중 0건").waitFor();
  console.log("PASS repeated outage, retry and empty response, including a warm browser");

  down = true;
  await entry();
  down = false;
  const [recovered] = await Promise.all([ticketResponse(), button("다시 불러오기").click()]);
  assert.equal(recovered.status(), 200);
  assert.equal((await recovered.json()).match, null);
  const preview = "예시 경기 둘러보기";
  const sample = dialog(preview);
  await button(preview).waitFor();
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
  await invitation();
  await dialog("초대 베타 안내").getByText(/지금은 신규 초대를 받지 않아요/).waitFor();
  assert.equal(await link("초대 코드 입력").count(), 0);
  await page.goto(appOrigin + "/create");
  await page.getByText(/지금은 신규 초대를 받지 않아요/).first().waitFor();
  assert.equal(await page.getByLabel("초대 코드", { exact:true }).count(), 0);
  assert.equal(signups, 0);
  assert.equal(enrollments, 0);
  console.log("PASS entry retry, read-only preview and closed invitations");

  matches = [fixture];
  const ticket = await entry("guest");
  assert.equal(ticket.match.title, fixture.title);
  await destination("이 경기 보기", "/match/" + fixture.id);
  await destination("전체 경기 보기", "/home");
  assert.equal(await page.locator('a[href^="/create"]').count(), 0);
  const html = await page.content();
  for (const field of Object.values(privateFields)) {
    assert.ok(!JSON.stringify(ticket).includes(field), "entry API leaked a private field");
    assert.ok(!html.includes(field), "entry page leaked a private field");
  }
  console.log("PASS guest match links and private-field isolation in ticket JSON and HTML");

  await page.goto(appOrigin+"/ops");
  await page.getByText(/운영자만 볼 수 있어요/).waitFor();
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
  }
  await fillInvite();
  invitesOpen = false;
  await button("초대 확인하고 계속하기").click();
  await page.getByText(/지금은 신규 초대를 받지 않아요/).waitFor();
  assert.equal(signups, 0);
  assert.equal(enrollments, 0);
  invitesOpen = true;
  await page.reload();
  await fillInvite();
  console.log("PASS malformed invitation status, retry, and closing before submission");
  assert.equal(signups, 0);
  await page.getByRole("button",{ name:"초대 확인하고 계속하기" }).click();
  await page.getByText(/초대 코드가 유효하지/).waitFor();
  assert.equal(signups, 1);
  assert.equal(enrollments, 1);
  assert.equal(await page.getByRole("button",{ name:"용병 모집하기" }).count(),0);
  console.log("PASS signed-out operator denial, consent, cookie round trip and invalid code denial");
  await entry("guest");
  await button(preview).waitFor();
  assert.equal(await link("용병 모집하기").count(), 0);
  enrolled = true;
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
  await entry("suspended");
  await destination("계정 상태 확인", "/account");
  assert.equal(await link("용병 모집하기").count(), 0);
  assert.equal(await button("초대 베타 안내").count(), 0);
  console.log("PASS suspended user has an account path and no invitation or create link");
} finally {
  await browser?.close();
  app.kill();
  api.closeAllConnections();
  api.close();
}
