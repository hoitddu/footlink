import { expect, test, type Page } from "@playwright/test";
import { createDemoSeed, DEMO_STORAGE_KEY } from "@/lib/demo-state/seed";

const origin = "http://127.0.0.1:3100";
const label = "예시 경기 둘러보기";
test.use({ viewport: { width: 320, height: 640 }, timezoneId: "Asia/Seoul" });

async function openTrial(page: Page) {
  await page.getByRole("button", { name: label, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: label });
  await expect(dialog).toContainText("체험용");
  await expect(dialog).toContainText("경기 조건 확인하기");
  return dialog;
}

test("one local trial changes seats only on approval, without credentials, web requests or persistence", async ({page}) => {
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "첫 방문자 시안" }).click();
  await expect(page.getByText("사람이 부족하면 모집하고, 뛰고 싶으면 신청하세요.", { exact: true })).toBeVisible();
  const before = await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)]);
  const traffic: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    // Opening the sheet may load a local JS/CSS chunk.
    if (url.origin !== origin || request.method() !== "GET" || !url.pathname.startsWith("/_next/static/")) {
      traffic.push(request.url());
    }
  });
  const dialog = await openTrial(page);
  const click = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  const capacity = async (seats: number) => {
    const card = dialog.getByRole("region", { name: "예시 경기 정보" });
    await expect(card).toContainText(seats + "자리 남음");
    await expect(card).toContainText("확정 " + (10 - seats) + " / 10명");
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  };
  await capacity(2);
  await expect(dialog.locator("input,textarea,a,form")).toHaveCount(0);
  await click("선수로 참가 신청하기");
  await capacity(2);
  await click("모집자로 신청 보기");
  await expect(dialog).toContainText("신청 1건 · 초록별");
  await click("참가 확정");
  await capacity(1);
  await click("선수로 결과 확인");
  await expect(dialog).toContainText("참가가 확정됐어요");
  await click("참가 취소 요청");
  await expect(dialog).toContainText("승인 대기");
  await capacity(1);
  await click("모집자로 취소 요청 보기");
  await capacity(1);
  await click("참가 취소 승인");
  await expect(dialog).toContainText("참가 취소 완료");
  await capacity(2);
  await click("처음부터 다시 체험하기");
  await click("선수로 참가 신청하기");
  await click("신청 철회");
  await expect(dialog).toContainText("신청을 철회했어요");
  await capacity(2);
  await click("첫 화면으로 돌아가기");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: label })).toBeFocused();
  expect(await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])).toEqual(before);
  expect(traffic).toEqual([]);
});

test("host can start and reset a round, leave or refresh without mixing it into the empty feed", async ({page}) => {
  const state = { ...createDemoSeed(Date.now()), matches: [], participationRequests: [], notifications: [] };
  await page.addInitScript(({ key, seed }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, seed);
  }, {key: DEMO_STORAGE_KEY, seed: JSON.stringify(state)});
  await page.goto(origin + "/home", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "아직 모집 중인 경기가 없어요" })).toBeVisible();
  const dialog = await openTrial(page);
  const press = (name: string) => dialog.getByRole("button", { name, exact: true }).press("Enter");
  await press("모집");
  await press("가상 선수 신청 받기");
  await press("참가 확정");
  await expect(dialog).toContainText("확정 9 / 10명");
  await press("다시 시작");
  await expect(dialog).toContainText("확정 8 / 10명");
  await press("선수로 참가 신청하기");
  await press("경기 목록으로 돌아가기");
  await expect(dialog).toBeHidden();
  await openTrial(page);
  await press("선수로 참가 신청하기");
  await press("모집자로 신청 보기");
  await press("참가 확정");
  await page.reload({ waitUntil: "networkidle" });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(0);
  const stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), DEMO_STORAGE_KEY);
  expect(stored.matches).toEqual([]);
  expect(stored.participationRequests).toEqual([]);
  await openTrial(page);
  await expect(dialog).toContainText("확정 8 / 10명");
});
