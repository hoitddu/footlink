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
const id = "00000000-0000-4000-8000-000000000001";
const user = { id, is_anonymous: true, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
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
  if (path === "/rest/v1/matches") return down ? reply(503, { message: "test outage" }) : reply(200, []);
  if (path === "/auth/v1/signup") {
    signups++;
    return reply(200, { user, access_token: "test-local-session", refresh_token: "test-local-replacement",
      token_type: "bearer", expires_in: 3600, expires_at: Math.trunc(Date.now()/1000)+3600 });
  }
  if (path === "/auth/v1/user") return reply(200, user);
  if (path === "/rest/v1/profiles") return reply(200, []);
  if (path === "/rest/v1/rpc/beta_status") return reply(200, { operator:false, suspended:false, enrolled:false });
  if (path === "/rest/v1/rpc/beta_enroll") enrollments++;
  if (path.startsWith("/rest/v1/rpc/")) return reply(200, false);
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
  const page = await browser.newPage({ viewport: {width:375, height:812}, timezoneId:"Asia/Seoul" });
  await page.route("**/*", route => [appOrigin,apiOrigin].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  page.setDefaultTimeout(14000);
  await page.goto(appOrigin);
  await page.getByRole("link", { name:"경기 찾기", exact:true }).click();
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
  await page.goto(appOrigin+"/ops");
  await page.getByText(/운영자만 볼 수 있어요/).waitFor();
  assert.equal(await page.getByText(/출시 확인표/).count(), 0);
  await page.goto(appOrigin+"/create");
  await page.getByRole("link", { name: "홈으로 돌아가기" }).waitFor();
  await page.getByLabel("초대 코드", { exact:true }).fill("LOCALTEST0000000");
  await page.locator("[name=adult]").check();
  await page.locator("[name=consent]").check();
  assert.equal(signups, 0);
  await page.getByRole("button",{ name:"초대 확인하고 계속하기" }).click();
  await page.getByText(/초대 코드가 유효하지/).waitFor();
  assert.equal(signups, 1);
  assert.equal(enrollments, 1);
  assert.equal(await page.getByRole("button",{ name:"용병 모집하기" }).count(),0);
  console.log("PASS signed-out operator denial, consent, cookie round trip and invalid code denial");
} finally {
  await browser?.close();
  app.kill();
  api.closeAllConnections();
  api.close();
}
