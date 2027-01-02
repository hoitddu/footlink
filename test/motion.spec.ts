import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:3100";

test("KakaoTalk sees a single static Motion image on home, invite and game links before hydration", async ({ request }) => {
  for (const route of ["/", "/home", "/join", "/match/match-suwon-yeongtong-solo"]) {
    const response = await request.get(origin + route, { headers: { "User-Agent": "KakaoTalk-Scrap" } });
    expect(response.ok()).toBeTruthy();
    const head = (await response.text()).split("</head>")[0];
    expect(head.match(/property="og:image"/g)).toHaveLength(1);
    expect(head).toContain('property="og:image" content="https://footlink-gray.vercel.app/motion/share-1200x600.png"');
    expect(head).toContain('property="og:image:width" content="1200"');
    expect(head).toContain('property="og:image:height" content="600"');
    expect(head).toContain('/motion/apple-touch-icon.png');
    expect(head).toContain('/motion/favicon.svg');
  }
});

test("C1 install icons and C2 favicon load at their intended dimensions", async ({ page }) => {
  await page.goto(origin);
  const sizes = await page.evaluate(async () => {
    const manifest = await fetch("/manifest.webmanifest").then(r => r.json());
    const icons: { src: string; purpose: string }[] = manifest.icons;
    const files = [...icons.map(icon => icon.src), "/motion/apple-touch-icon.png", "/motion/favicon.png",
      "/motion/share-1200x600.png", "/motion/og-1200x630.png"];
    const pixels = await Promise.all(files.map(async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }));
    return { pixels, purpose: icons.map(item => item.purpose), start: manifest.start_url };
  });
  expect(sizes).toEqual({
    pixels: [[192, 192], [512, 512], [512, 512], [180, 180], [32, 32], [1200, 600], [1200, 630]],
    purpose: ["any", "any", "maskable"], start: "/",
  });
});

test("home filters transfer to the feed, and hosting stays reachable without changing filters", async ({ page }) => {
  await page.goto(origin);
  await page.getByRole("link", { name: "이 경기 보기" }).waitFor();
  await page.getByLabel("경기 지역", { exact: true }).selectOption("suwon");
  await page.getByLabel("경기 날짜", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "풋살", exact: true }).click();
  const tabs = page.getByRole("group", { name: "경기 메뉴" });
  await tabs.getByRole("button", { name: "모집하기" }).click();
  await expect(page.getByRole("link", { name: "모집 글 작성" })).toHaveAttribute("href", "/create");
  await tabs.getByRole("button", { name: "경기 찾기" }).click();
  await page.getByRole("link", { name: /^경기 (\d+개|목록) 보기$/ }).click();
  await expect(page).toHaveURL(/\/home\?/);
  const query = new URL(page.url()).searchParams;
  expect(query.get("region")).toBe("suwon");
  expect(query.get("sport")).toBe("futsal");
  expect(query.has("date")).toBe(false);
  await expect(page.getByRole("article").first()).toBeVisible();
});
