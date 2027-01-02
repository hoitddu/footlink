import { expect, test, type Page } from "@playwright/test";
import { buildContextQuery, parseFeedContext } from "../src/lib/context";

const origin = "http://127.0.0.1:3100";
test.use({ timezoneId: "Asia/Seoul", viewport: { width: 390, height: 844 } });

async function openFeed(page: Page) {
  await page.goto(origin + "/home");
  await expect(page.getByText("미리보기용 예시 경기입니다.").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(5);
}

test("mobile filter sheet stages changes, restores focus and preserves choices across match details", async ({ page }) => {
  await openFeed(page);
  const filters = page.getByRole("button", { name: /^상세 필터/ });
  const sheet = page.getByRole("dialog", { name: "상세 필터" });
  await filters.click();
  await sheet.getByRole("button", { name: "실외" }).click();
  await page.keyboard.press("Escape");
  await expect(filters).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(5);
  await filters.click();
  await expect(sheet.getByRole("button", { name: "실외" })).toHaveAttribute("aria-pressed", "false");
  await sheet.getByRole("button", { name: "실내" }).click();
  await sheet.getByRole("button", { name: "초급" }).click();
  await sheet.getByRole("button", { name: "경기 1건 보기" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("article").click();
  await expect(page).toHaveURL(/match-suwon-yeongtong-solo/);
  expect(page.url()).not.toMatch(/[?&](lat|lng)=/);
  await page.getByRole("link", { name: "홈으로 돌아가기" }).click();
  await expect(filters).toHaveAccessibleName("상세 필터 2개 적용");
  await expect(page.getByRole("article")).toContainText("영통 실내구장");
  await page.getByRole("button", { name: "18시 이후" }).click();
  await page.getByRole("button", { name: "풋살", exact: true }).click();
  await page.getByRole("button", { name: "전체 경기 보기" }).click();
  await expect(page.getByRole("article")).toHaveCount(5);
  await expect(filters).toHaveAccessibleName("상세 필터");
});

test("desktop filters immediately apply fee caps, allow keyboard use and reset", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 850 });
  await openFeed(page);
  const sidebar = page.getByRole("complementary", { name: "상세 필터" });
  await expect(sidebar).toBeInViewport();
  const left = await sidebar.boundingBox();
  const first = await page.getByRole("article").first().boundingBox();
  expect(first!.x).toBeGreaterThan(left!.x + left!.width);
  expect(first!.width + left!.width).toBeGreaterThan(950);
  await sidebar.getByRole("button", { name: "무료" }).press("Enter");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("화서 실내 풋살장");
  await page.reload();
  await expect(sidebar.getByRole("button", { name: "무료" })).toHaveAttribute("aria-pressed", "true");
  await sidebar.getByRole("button", { name: "1만원 이하" }).press("Space");
  await expect(page.getByRole("article")).toHaveCount(3);
  await sidebar.getByRole("button", { name: "마지막 한 자리만 보기" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await sidebar.getByRole("button", { name: "초기화" }).click();
  await expect(page.getByRole("article")).toHaveCount(5);
});

test("small phones, landscape, tablets and desktop show all entry actions without clipping", async ({ page }) => {
  await page.goto(origin);
  await page.evaluate(() => document.fonts.ready);
  const assets = await page.evaluate(async () => {
    const manifest = await fetch("/manifest.webmanifest").then(response => response.json());
    const shareImage = document.querySelector<HTMLMetaElement>('meta[property="og:image"]')!.content;
    const paths = [new URL(shareImage).pathname, ...manifest.icons.map((icon: { src: string }) => icon.src)];
    return Promise.all(paths.map(async path => {
      const image = new Image();
      image.src = path;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }));
  });
  expect(assets).toEqual([[1200, 600], [192, 192], [512, 512], [512, 512]]);
  for (const [width, height] of [[320,640], [390,844], [812,375], [768,1024], [1366,850]]) {
    await page.setViewportSize({ width, height });
    for (const name of ["이 경기 보기", "전체 경기 보기", "용병 모집하기"]) {
      await expect(page.getByRole("link", { name })).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test("free fees round-trip and invalid filters do not hide results", () => {
  const context = parseFeedContext({ maxFee: "0", skill: "beginner", setting: "indoor" });
  expect(parseFeedContext(Object.fromEntries(new URLSearchParams(buildContextQuery(context)))))
    .toMatchObject({ maxFee: 0, skillLevel: "beginner", setting: "indoor" });
  expect(parseFeedContext({ maxFee: "-1", skill: "x", setting: "any" }))
    .toMatchObject({ maxFee: undefined, skillLevel: undefined, setting: undefined });
});

test("enlarged mobile form keeps steppers and keyboard focus clear of the review bar", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto(origin + "/create");
  await page.addStyleTag({ content: "html { font-size:200% !important }" });
  const summary = page.getByRole("complementary", { name: "모집 요약" });
  await expect(summary).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  for (const name of ["모집 인원 늘리기", "1인 참가비 늘리기", "입문", "초급"]) {
    const button = page.getByRole("button", { name, exact: true });
    await button.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(button).toBeFocused();
    await expect.poll(async () => {
      const rect = await button.boundingBox();
      return rect!.x >= 0 && rect!.x + rect!.width <= 320 && rect!.y + rect!.height <= (await summary.boundingBox())!.y;
    }).toBe(true);
  }
});

test("narrow screens with 200% text keep filter actions readable and fee on one line", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 660 });
  await openFeed(page);
  await page.addStyleTag({ content: "html { font-size:200% !important }" });
  await page.getByRole("button", { name: "상세 필터" }).click();
  const apply = page.getByRole("button", { name: "경기 5건 보기" });
  await expect(apply).toBeInViewport({ ratio: 1 });
  expect((await apply.boundingBox())!.height).toBeLessThan(110);
  await apply.click();
  await page.getByRole("article").filter({ hasText: "영통 실내구장" }).click();
  await page.waitForURL(/match-suwon-yeongtong-solo/);
  await page.addStyleTag({ content: "html { font-size:200% !important }" });
  const price = page.getByRole("complementary", { name: "경기 참여" }).getByText("10,000원", { exact: true });
  await expect(price).toBeInViewport({ ratio: 1 });
  expect(await price.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.1);
});

test("visitor preview is keyboard accessible, local and readable with doubled text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(origin);
  await expect(page.getByRole("link", { name: "이 경기 보기" })).toBeVisible();
  await page.getByRole("button", { name: "첫 방문자 시안" }).press("Enter");
  await expect(page.getByRole("link", { name: "용병 모집하기" })).toHaveAttribute("href", "/create");
  await expect(page.locator('a[href^="/signup"],form[action="/auth/start"]')).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/가입|초대/);
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  const host = page.getByRole("button", { name: "모집 방법 보기" });
  const guide = page.getByRole("dialog", { name: "예시 경기 둘러보기" });
  await host.press("Enter");
  await expect(guide.getByRole("button", { name: "모집", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(guide).toContainText("구장과 시간 정하기");
  await expect(guide).toContainText("체험용");
  await page.keyboard.press("Escape");
  await expect(host).toBeFocused();
  const sample = page.getByRole("button", { name: "예시 경기 둘러보기" });
  await sample.press("Enter");
  await expect(guide).toContainText("경기 조건 확인하기");
  await guide.getByRole("button", { name: "첫 화면으로 돌아가기" }).press("Enter");
  await expect(sample).toBeFocused();
  await page.getByRole("button", { name: "이용 안내" }).click();
  await expect(page.getByRole("dialog")).toContainText("예시 화면에서는");
  await expect(page.getByRole("link", { name: "초대 코드 입력" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  for (const width of [320, 390, 430, 812, 1280]) {
    await page.setViewportSize({ width, height: width === 812 ? 375 : 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.locator("main :is(button,a)").evaluateAll(items => items.every(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44 && el.scrollWidth <= el.clientWidth + 1;
    }))).toBe(true);
  }
  await page.getByRole("button", { name: "회원 시안" }).click();
  await expect(page.getByRole("link", { name: "이 경기 보기" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("footlink-demo-state-v1"))).toBeNull();
  await page.getByRole("link", { name: "이 경기 보기" }).click();
  await expect(page.getByRole("heading", { name: "경기 상세" })).toBeVisible();
});
