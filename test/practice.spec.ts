import { expect, test, type Page } from "@playwright/test";

const origin = "http://127.0.0.1:3100";
const practice = origin + "/ops/practice";
const choose = (page: Page, name: string) =>
  page.getByRole("group", { name: "가상 역할 선택" }).getByRole("button", { name }).click();
const click = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
// The streamed page may briefly contain a hidden copy of the form during
// hydration. Require one accessible field and one final backing input.
async function venueField(page: Page) {
  const input = page.getByRole("textbox", { name: "가상 구장 이름", exact: true });
  await expect(input).toHaveCount(1);
  await expect(input).toBeEditable();
  await expect(page.getByLabel("가상 구장 이름", { exact: true })).toHaveCount(1);
  return input;
}
const fits = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
};

test.beforeEach(async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
});

test("a 320px rehearsal keeps contacts, capacity and notifications scoped to each role", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const sends: string[] = [];
  page.on("request", req => {
    if (req.method() !== "GET" || req.url().includes("/api/")) sends.push(req.url());
  });
  await page.goto(practice);
  await fits(page);
  const venue = await venueField(page);
  await venue.fill("테스트 훈련장");
  await click(page, "가상 경기 등록");
  await expect(page.getByRole("heading", { name: "테스트 훈련장" })).toBeVisible();
  await choose(page, "초록별");
  await expect(page.getByText("모집자 연락처 비공개")).toBeVisible();
  await click(page, "참여 요청 보내기");
  await expect(page.getByText("남은 자리 2 / 2")).toBeVisible();
  await choose(page, "모집자");
  await expect(page.getByText("새 참가 요청이 도착했어요")).toBeVisible();
  await click(page, "안내 확인했어요");
  await expect(page.getByText("확인 완료")).toBeVisible();
  await click(page, "참가 확정");
  await expect(page.getByText("남은 자리 1 / 2")).toBeVisible();
  await choose(page, "초록별");
  await expect(page.getByText("참가가 최종 확정됐어요")).toBeVisible();
  await expect(page.getByText("모집자 연락처 공개")).toBeVisible();
  await expect(page.locator('main a[href^="tel:"],main a[href^="sms:"],main a[href^="https:"]')).toHaveCount(0);
  await fits(page);
  await choose(page, "파랑새");
  await expect(page.getByText("모집자 연락처 비공개")).toBeVisible();
  await expect(page.getByText("참가가 최종 확정됐어요")).toHaveCount(0);
  await choose(page, "초록별");
  await click(page, "참가 취소 요청");
  await expect(page.getByText("남은 자리 1 / 2")).toBeVisible();
  await choose(page, "모집자");
  await expect(page.getByText("참가 취소 요청이 있어요")).toBeVisible();
  await click(page, "참가 취소 승인");
  await choose(page, "초록별");
  await expect(page.getByText("남은 자리 2 / 2")).toBeVisible();
  await expect(page.getByText("모집자 연락처 비공개")).toBeVisible();
  await expect(page.getByText("참가 취소 완료")).toBeVisible();
  await fits(page);
  await click(page, "연습 초기화");
  await expect(page.getByLabel("가상 구장 이름")).not.toHaveValue("테스트 훈련장");
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("테스트 훈련장");
  expect(sends).toEqual([]);
});

test("one seat closes competing applications, full cancellation hides contact, reload resets", async ({ page }) => {
  await page.goto(practice);
  const venue = await venueField(page);
  await venue.fill("https://example.invalid");
  await click(page, "가상 경기 등록");
  await expect(page.getByText("전화번호, 이메일, 링크를 지워 주세요.")).toBeVisible();
  await venue.fill("가상 코트");
  await click(page, "1명");
  await click(page, "가상 경기 등록");
  await choose(page, "파랑새");
  await click(page, "참여 요청 보내기");
  await click(page, "신청 철회");
  await click(page, "참여 요청 보내기");
  await choose(page, "초록별");
  await click(page, "참여 요청 보내기");
  await choose(page, "모집자");
  await page.getByRole("article", { name: "초록별" }).getByRole("button", { name: "참가 확정" }).click();
  await expect(page.getByText("남은 자리 0 / 1")).toBeVisible();
  await choose(page, "파랑새");
  await expect(page.getByRole("heading", { name: "신청 종료" })).toBeVisible();
  await expect(page.getByRole("button", { name: "참여 요청 보내기" })).toHaveCount(0);
  await choose(page, "모집자");
  page.once("dialog", dialog => dialog.accept());
  await click(page, "경기 전체 취소");
  await choose(page, "초록별");
  await expect(page.getByText("경기 취소 완료")).toBeVisible();
  await expect(page.getByText("모집자 연락처 비공개")).toBeVisible();
  await expect(page.getByText("가상 코트 경기가 취소됐어요. 방문하지 마세요.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "가상 경기 등록" })).toBeVisible();
  await expect(page.getByRole("group", { name: "가상 역할 선택" })).toHaveCount(0);
});
