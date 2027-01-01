import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:3100";

test("mobile profile exposes account and privacy pages without enabling any demo email delivery", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(origin + "/profile");
  await expect(page.getByRole("button", { name: "만 19세" })).toBeVisible();
  await expect(page.getByRole("button", { name: "10대" })).toHaveCount(0);
  await page.getByRole("link", { name: "계정 관리 및 이메일 로그인" }).click();
  await expect(page.getByText(/미리보기에서는 이메일 연결/).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "인증번호 받기" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "운영자 도구" })).toHaveCount(0);
  await page.getByRole("link", { name: "이용 규칙과 개인정보 처리 안내" }).click();
  await expect(page.getByRole("heading", { name: "개인정보 문의와 동의 철회" })).toBeVisible();
  await expect(page.getByText(/만 19세 이상/).filter({ visible: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole("link", { name: "계정 관리에서 요청하기" }).click();
  await expect(page).toHaveURL(origin + "/account");
});
