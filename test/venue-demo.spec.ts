import { expect, test } from "@playwright/test";

// These browser checks stop before any submission unless the demo banner is present.
const origin = "http://127.0.0.1:3100";
test.use({ timezoneId: "Asia/Seoul", viewport: { width: 320, height: 700 } });

test("demo organizer can record attendance, settlement and a correction without moving funds", async ({ page }) => {
  await page.goto(origin + "/attendance");
  await expect(page.getByText(/예시 경기입니다. 새로고침하면/).filter({ visible: true })).toBeVisible();
  await expect(page.getByText("산출 불가").filter({ visible: true })).toBeVisible();
  const first = page.getByRole("group", { name: "수원킥", exact: true });
  const second = page.getByRole("group", { name: "영통가드", exact: true });
  await first.getByRole("button", { name: "출석" }).click();
  await first.getByRole("button", { name: "기록 저장" }).click();
  await expect(page.getByText("100%", { exact: true }).filter({ visible: true })).toBeVisible();
  await second.getByRole("button", { name: "무단 불참" }).click();
  await expect(second.getByRole("button", { name: "기록 저장" })).toBeDisabled();
  await second.getByRole("button", { name: "환불 전" }).click();
  await second.getByRole("button", { name: "기록 저장" }).click();
  await expect(page.getByText("50%", { exact: true }).filter({ visible: true })).toBeVisible();
  await second.getByRole("button", { name: "수정" }).click();
  await second.getByRole("button", { name: "취소" }).click();
  await second.getByRole("button", { name: "환불 완료" }).click();
  await second.getByRole("button", { name: "기록 저장" }).click();
  await expect(second.getByText("취소 · 환불 완료")).toBeVisible();
  await expect(page.getByText("100%", { exact: true }).filter({ visible: true })).toBeVisible();
  await page.getByText("모집할 때 가장 아쉬웠던 점은요?").filter({ visible: true }).click();
  await page.getByRole("button", { name: "늦은 응답" }).click();
  await page.getByRole("button", { name: "의견 보내기" }).click();
  await expect(page.getByText("미리보기에서는 의견이 전송되지 않아요.").filter({ visible: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("demo applicant selects only one reason for not applying", async ({ page }) => {
  await page.goto(origin + "/home");
  await expect(page.getByText("미리보기용 예시 경기입니다.").filter({ visible: true })).toBeVisible();
  await page.getByText("신청을 망설인 가장 큰 이유는요?").filter({ visible: true }).click();
  const group = page.getByRole("group", { name: "이유 한 가지 선택" });
  const send = group.getByRole("button", { name: "의견 보내기" });
  await expect(send).toBeDisabled();
  const distance = group.getByRole("button", { name: "거리" });
  await distance.click();
  await group.getByRole("button", { name: "실력 차이" }).click();
  await expect(distance).toHaveAttribute("aria-pressed", "false");
  await send.click();
  await expect(page.getByText("미리보기에서는 의견이 전송되지 않아요.").filter({ visible: true })).toBeVisible();
});
