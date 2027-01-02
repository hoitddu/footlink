import { test, expect } from "@playwright/test";
import { canOpen, gates, validEvidence, requiredChecks, staffingReady, validGroupCapacity } from "../src/lib/beta-safety";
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
  expect(staffingReady({verified_operators:2})).toBe(false);
  expect(staffingReady({verified_operators:1,open_critical:0})).toBe(false);
  expect(staffingReady({verified_operators:2,open_critical:1})).toBe(false);
  expect(staffingReady({verified_operators:2,open_critical:0})).toBe(true);
});

test("direct launch admits a solo operator only with all 18 checks and no urgent case", () => {
  const required = requiredChecks(100, true);
  expect(required).toHaveLength(18);
  const checks = Object.fromEntries(required.map(code => [code, "확인"]));
  expect(canOpen(checks, 100, true)).toBe(true);
  for (const key of required) expect(canOpen({ ...checks, [key]: " " }, 100, true)).toBe(false);
  expect(canOpen(checks, 30, true)).toBe(false);
  expect(canOpen(checks, 101, true)).toBe(false);
  expect(canOpen({ ...checks, G01: "확인", G02: "확인" }, 100)).toBe(false);
  const solo = { verified_operators: 1, open_critical: 0 };
  expect(staffingReady(solo, true)).toBe(true);
  expect(staffingReady(solo, false)).toBe(false);
  expect(staffingReady({ ...solo, verified_operators: 0 }, true)).toBe(false);
  expect(staffingReady({ ...solo, open_critical: 1 }, true)).toBe(false);
  expect(staffingReady({ verified_operators: 1 }, true)).toBe(false);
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

test("operator demo is read-only and exposes all launch checks by keyboard", async ({ page }) => {
  await page.goto(origin + "/ops");
  await expect(page.getByText("미리보기 · 변경 불가").filter({ visible: true })).toBeVisible();
  await page.getByText("출시 확인표 · 0 / 22").filter({ visible: true }).press("Enter");
  await expect(page.locator("summary").filter({ hasText: "대기 ·", visible: true })).toHaveCount(22);
  await page.getByText(/대기 · P01/).filter({ visible: true }).press("Enter");
  await expect(page.getByRole("button", { name: "확인표 저장" })).toBeDisabled();
  await page.getByText("초대 관리", { exact: true }).filter({ visible: true }).press("Enter");
  await expect(page.getByRole("button", { name: "초대 열기" })).toBeDisabled();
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
