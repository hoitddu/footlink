import { expect, test } from "@playwright/test";

test("demo navigation never warms a live activity snapshot", async ({ context, page }) => {
  const origin = "http://127.0.0.1:3100";
  const snapshots: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/activity-snapshot") snapshots.push(url.pathname);
    return url.origin === origin ? route.continue() : route.abort();
  });
  await page.goto(origin + "/home");
  await expect(page.getByText("미리보기용 예시 경기입니다.").filter({ visible: true })).toBeVisible();
  const activity = page.getByRole("link", { name: "내 활동", exact: true });
  await activity.hover();
  await activity.focus();
  await activity.click();
  await expect(page.getByRole("heading", { name: "내 활동", exact: true })).toBeVisible();
  expect(snapshots).toEqual([]);
});
