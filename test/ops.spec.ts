import { test, expect } from "@playwright/test";
import { canOpen, gates, validEvidence, requiredChecks, staffingReady, validGroupCapacity } from "../src/lib/beta-safety";
import { parseReadiness, isLaunchReady, readDecisions, freeLimitsOk } from "../src/lib/launch-checks";
import { safeAction, unwrapAction } from "../src/lib/errors";

const origin = "http://127.0.0.1:3100";
test.use({ viewport: { width: 320, height: 660 }, timezoneId: "Asia/Seoul" });

test("an evidence record cannot by itself open the beta", () => {
  const all = Object.keys(gates);
  expect(all).toHaveLength(22);
  const base = Object.fromEntries(all.filter(k => k.startsWith("P") || k === "M01").map(k => [k, "local check"]));
  expect(canOpen(base, 5)).toBe(true);
  expect(canOpen({ ...base, P01: "" }, 5)).toBe(false);
  expect(canOpen(base, 10)).toBe(false);
  const full = { ...base, S01: "대관", S02: "목록", G01: "승인" };
  expect(canOpen(full, 10)).toBe(true);
  expect(canOpen(full, 30)).toBe(false);
  expect(canOpen({ ...full, G02: "10인 결과 승인" }, 30)).toBe(true);
  expect(canOpen(full, 31)).toBe(false);
  for (const note of ["", "０１０－００００－００００", "링크 https://example.invalid", "a@b.invalid"]) {
    expect(validEvidence(note, 200)).toBe(false);
  }
});

test("per-stage checks and current staffing are independent of operator evidence", () => {
  expect([5,10,30].map(n => requiredChecks(n).length)).toEqual([16,19,20]);
  expect(staffingReady({})).toBe(false);
  expect(staffingReady({verified_operators:1,open_critical:2,safeguards_ok:true}, true)).toBe(true);
  expect(staffingReady({verified_operators:1,open_critical:-1,safeguards_ok:true}, true)).toBe(false);
  expect(staffingReady({verified_operators:2,open_critical:0,safeguards_ok:false})).toBe(false);
  expect(staffingReady({verified_operators:2})).toBe(false);
  expect(staffingReady({verified_operators:1,open_critical:0})).toBe(false);
  expect(staffingReady({verified_operators:2,open_critical:1})).toBe(false);
  expect(staffingReady({verified_operators:2,open_critical:0})).toBe(true);
});

test("direct launch requires four explicit decisions and all eight automatic checks", () => {
  const manual = { account: true, game: true, contact: true, safety: true };
  const automatic = { permissions: true, capacity: true, metrics: true, staff: true, incidents: true };
  const web = { policy: true, budget: true, kakao: true };
  const raw = { manual, automatic, checked_at: new Date().toISOString() };
  expect(isLaunchReady(parseReadiness(raw, web))).toBe(true);
  for (const key of Object.keys(manual)) {
    expect(isLaunchReady(parseReadiness({ ...raw, manual: { ...manual, [key]: false } }, web))).toBe(false);
  }
  for (const key of Object.keys(automatic)) {
    expect(isLaunchReady(parseReadiness({ ...raw, automatic: { ...automatic, [key]: false } }, web))).toBe(false);
  }
  for (const key of Object.keys(web)) {
    expect(isLaunchReady(parseReadiness(raw, { ...web, [key]: false }))).toBe(false);
  }
  for (const value of [null, {}, { ...raw, automatic: {} }, { ...raw, checked_at: null },
    { ...raw, checked_at: "yesterday" }, { ...raw, manual: { ...manual, game: "true" } }]) {
    expect(parseReadiness(value, web)).toBeNull();
  }
  const legacy = Object.fromEntries(Object.keys(gates).map(code => [code, "이전 근거"]));
  expect(canOpen(legacy, 100)).toBe(false);
  const solo = { verified_operators: 1, open_critical: 0 };
  expect(staffingReady(solo, true)).toBe(true);
  expect(staffingReady(solo, false)).toBe(false);
  expect(staffingReady({ ...solo, verified_operators: 0 }, true)).toBe(false);
  expect(staffingReady({ ...solo, open_critical: 1 }, true)).toBe(false);
  expect(staffingReady({ verified_operators: 1 }, true)).toBe(false);
});

test("unchecked decisions clear only on an explicit form and never accept duplicate values", () => {
  const form = new FormData();
  expect(readDecisions(form)).toBeNull();
  form.set("checkForm", "v1");
  form.set("automatic", "true");
  expect(readDecisions(form)).toEqual({ p_account: false, p_game: false, p_contact: false, p_safety: false });
  form.set("game", "false");
  expect(readDecisions(form)).toBeNull();
  form.set("game", "on");
  form.append("game", "on");
  expect(readDecisions(form)).toBeNull();
});

test("lookup limits allow stopped providers, reject unknown counts and sender credentials", () => {
  const address = { ready: false, day: 0, month: 0 };
  const search = { ready: true, day: 100, month: 1000 };
  expect(freeLimitsOk({ address, search }, {})).toBe(true);
  for (const invalid of [null, {}, { ...search, day: 101 }, { ...search, month: 1001 },
    { ...search, day: -1 }, { ...search, day: "1" }, { ...search, month: 50 }]) {
    expect(freeLimitsOk({ address, search: invalid }, {})).toBe(false);
  }
  for (const key of ["FOOTLINK_EMAIL_OPT_IN", "RESEND_API_KEY", "FOOTLINK_MAIL_MODE", "SUPABASE_SERVICE_ROLE_KEY"]) {
    expect(freeLimitsOk({ address, search }, { [key]: "ready" })).toBe(false);
  }
});

test("group links admit integer capacities up to 100", () => {
  for (const n of [1, 4, 30, 31, 99, 100]) expect(validGroupCapacity(n)).toBe(true);
  for (const n of [NaN, Infinity, -1, 0, 1.2, 101]) expect(validGroupCapacity(n)).toBe(false);
});

test("only allowlisted server error codes reach the page", async () => {
  const limit = await safeAction(async () => { throw { message: "RATE_LIMIT_HOUR" }; });
  expect(() => unwrapAction(limit)).toThrow("RATE_LIMIT_HOUR");
  const fail = await safeAction(async () => { throw new Error("설정 오류 (private details)"); });
  expect(fail).toEqual({ ok: false, code: null });
  expect(unwrapAction(await safeAction(async () => 123))).toEqual(123);
});

test("report blocks contact text and block requires explicit confirmation", async ({ page }) => {
  await page.goto(origin + "/safety?match=match-suwon-ingye-urgent&target=profile-junseo");
  await expect(page.getByText(/미리보기입니다/).filter({ visible: true })).toBeVisible();
  await page.getByLabel("사유").selectOption("privacy");
  await page.getByLabel("발생한 일").fill("010-0000-0000");
  await page.getByRole("button", { name: "신고 접수하기" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("연락처나 링크 없이");
  await page.getByText("상대방 차단", { exact: true }).filter({ visible: true }).press("Enter");
  await page.getByRole("checkbox").press("Space");
  await page.getByRole("button", { name: "차단하기", exact: true }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "연습이 끝났어요" })).toBeVisible();
});

test("operator demo shows only the four read-only decisions", async ({ page }) => {
  await page.goto(origin + "/ops");
  await expect(page.getByText("미리보기 · 변경 불가").filter({ visible: true })).toBeVisible();
  const card = page.getByRole("region", { name: "출시 전 확인" });
  await expect(card.getByRole("checkbox")).toHaveCount(4);
  for (const item of await card.getByRole("checkbox").all()) await expect(item).toBeDisabled();
  await expect(page.getByText(/필수 증빙|단계별 초대 기록/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "가입 열기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "가입 닫기" })).toHaveCount(0);
  await expect(page.getByText("· 표본 부족").filter({ visible: true })).toBeVisible();
});

test("privacy and account pages support a 200% root font without horizontal scrolling", async ({ page }) => {
  for (const path of ["/privacy", "/account", "/safety", "/ops"]) {
    await page.goto(origin + path);
    await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    await page.evaluate(() => document.fonts.ready);
    const excess = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect.soft(excess, path).toEqual(0);
  }
});
