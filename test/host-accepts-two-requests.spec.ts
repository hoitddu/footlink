import { expect, test, type Page } from "@playwright/test";

// Only the local demo supplies the identity switcher and its in-memory fixtures.
const origin = "http://127.0.0.1:3100";
test.use({ timezoneId: "Asia/Seoul", viewport: { width: 390, height: 844 } });

async function switchRole(page: Page, nickname: string) {
  const switcher = page.locator("summary").filter({ hasText: "데모 사용자 변경" });
  await switcher.click();
  await page.getByRole("button", { name: new RegExp(nickname) }).click();
  await expect(switcher).toContainText(nickname);
  await switcher.click();
}

for (const enlarged of [false, true]) {
  test(`player cancellation and host approval · ${enlarged ? "keyboard at 200%" : "touch controls"}`, async ({ page, context }) => {
    const activate = async (control: import("@playwright/test").Locator) => {
      if (enlarged) await control.press("Enter");
      else await control.click();
    };
    await context.route("**/*", (route) => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    await page.goto(origin + "/activity");
    if (enlarged) await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    await switchRole(page, "준서팀장");
    await activate(page.getByRole("button", { name: /내 모집/ }));

    const card = page.getByRole("article").filter({ hasText: "인계 풋살존" });
    const dialog = page.getByRole("dialog");
    await activate(card.getByRole("button", { name: "연락 공유" }));
    await activate(dialog.getByRole("button", { name: "연락처 공유하기" }));
    await activate(card.getByRole("button", { name: "자리 확정" }));
    await activate(dialog.getByRole("button", { name: "참가 확정하기" }));
    await expect(card.getByText("1자리", { exact: true })).toBeVisible();
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toEqual(0);
    await expect(card.getByRole("button", { name: "취소 승인" })).toHaveCount(0);

    await switchRole(page, "민호FC");
    await activate(page.getByRole("button", { name: /참가 신청/ }));
    const call = card.getByRole("button", { name: "전화하기" });
    await expect(call).toBeVisible();
    await expect(card.locator('a[href^="tel:"], a[href^="sms:"], a[href*="open.kakao.com"]')).toHaveCount(0);
    await activate(call);
    await expect(card.getByText("미리보기에서는 연결되지 않아요")).toBeVisible();
    await activate(card.getByRole("button", { name: "참가 취소 요청" }));
    await activate(dialog.getByRole("button", { name: "취소 요청 보내기" }));
    await expect(card.getByText("참가 확정 · 취소 요청 중")).toBeVisible();

    await switchRole(page, "준서팀장");
    await activate(page.getByRole("link", { name: "알림 보기" }));
    await activate(page.getByRole("link", { name: /참가 취소 요청이 있어요/ }));
    await expect(card.getByText("1자리", { exact: true })).toBeVisible();
    await activate(card.getByRole("button", { name: "취소 승인" }));
    await activate(dialog.getByRole("button", { name: "참가 취소 승인" }));
    await expect(card.getByText("2자리", { exact: true })).toBeVisible();

    await switchRole(page, "민호FC");
    await activate(page.getByRole("link", { name: "알림 보기" }));
    await activate(page.getByRole("link", { name: /참가 취소 승인/ }));
    await expect(card.getByText("참가 취소가 승인됐어요.")).toBeVisible();
    await expect(card.getByRole("button", { name: "전화하기" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "참가 취소 요청" })).toHaveCount(0);
  });
}
