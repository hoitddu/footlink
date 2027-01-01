import { expect, test, type Page } from "@playwright/test";
import { createDemoSeed, DEMO_STORAGE_KEY } from "../src/lib/demo-state/seed";

// Standalone local demo, with both map and search features disabled. Never open a real map.
const origin = "http://127.0.0.1:3100";
const cityCenter = { lat: 37.2636, lng: 127.0286 };
test.use({ timezoneId: "Asia/Seoul", viewport: { width: 320, height: 720 } });

async function openDemo(page: Page) {
  await page.goto(origin + "/home");
  await expect(page.getByText("미리보기용 예시 경기입니다.").filter({ visible: true })).toBeVisible();
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

test("keyless map selection keeps filters and the venue through details, back and refresh", async ({ page }) => {
  const external: string[] = [];
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:3100\/)/, route => {
    external.push(new URL(route.request().url()).hostname);
    return route.abort();
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await openDemo(page);
  await page.getByRole("button", { name: "축구", exact: true }).click();
  await page.getByRole("combobox", { name: "경기 정렬" }).selectOption("time");
  const toggle = page.getByRole("button", { name: "지도 보기", exact: true });
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const map = page.getByRole("region", { name: "수원 모집 경기 지도" });
  await expect(map.getByRole("status")).toContainText("지도를 표시할 수 없어요");
  const venue = page.getByRole("combobox", { name: "경기장 선택" });
  await expect(venue.getByRole("option")).toHaveCount(2);
  await expect(venue).toHaveValue("match-suwon-yeongtong-solo");
  await page.getByRole("button", { name: "다음 경기장" }).press("Enter");
  await expect(venue).toHaveValue("match-suwon-west");
  const card = page.getByRole("article");
  await expect(card).toContainText("서수원 그린필드");
  await expect(card).toContainText("4자리 남음");
  await fits(page);
  await card.click();
  await expect(page).toHaveURL(/\/match\/match-suwon-west\?/);
  expect(page.url()).not.toMatch(/[?&](lat|lng)=/);
  await expect(page.getByRole("region", { name: "서수원 그린필드 위치" })).toHaveCount(0);
  await page.getByRole("button", { name: "경기장 지도 보기" }).press("Enter");
  await expect(page.getByRole("region", { name: "서수원 그린필드 위치" })).toContainText("지도를 표시할 수 없어요");
  const address = "경기 수원시 권선구 금곡로 205";
  await expect(page.getByRole("link", { name: "네이버 지도에서 보기" }))
    .toHaveAttribute("href", "https://map.naver.com/p/search/" + encodeURIComponent(address));
  await page.getByRole("button", { name: "주소 복사" }).click();
  await expect(page.getByLabel("경기장 주소 복사")).toHaveValue(address);
  await fits(page);
  await page.getByRole("link", { name: "홈으로 돌아가기" }).click();
  await expect(venue).toHaveValue("match-suwon-west");
  await page.reload();
  await expect(venue).toHaveValue("match-suwon-west");
  await expect(page.getByRole("button", { name: "축구", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("combobox", { name: "경기 정렬" })).toHaveValue("time");
  await page.getByRole("button", { name: "목록 보기", exact: true }).click();
  await expect(card).toHaveCount(2);
  await expect(map).toHaveCount(0);
  expect(page.url()).not.toMatch(/[?&](view|venue)=/);
  expect(external).toEqual([]);
});

test("a saved venue is reusable in recruitment and removable only in the same demo profile", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("article").filter({ hasText: "영통 실내구장" }).click();
  await page.getByRole("button", { name: "구장 즐겨찾기" }).click();
  await expect(page.getByRole("button", { name: "즐겨찾기 해제" })).toHaveAttribute("aria-pressed", "true");
  await page.goto(origin + "/create");
  await page.getByRole("button", { name: "지도에서 경기장 찾기" }).click();
  const saved = page.getByRole("region", { name: "즐겨찾는 경기장" });
  await saved.getByRole("button").filter({ hasText: "영통 실내구장" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const choice = page.getByRole("button").filter({ hasText: "영통 실내구장" });
  await expect(choice).toContainText("중부대로 1590");
  await expect(page.getByRole("checkbox", { name: "구장 예약을 확인했습니다" })).not.toBeChecked();
  await choice.click();
  await expect(page.getByLabel("위도", { exact: true })).toHaveValue("37.2524");
  await expect(page.getByLabel("경도", { exact: true })).toHaveValue("127.0718");
  await fits(page);
  await page.goto(origin + "/profile");
  const summary = page.getByText("즐겨찾는 구장 1곳", { exact: true });
  await expect(summary).toBeVisible();
  await page.getByRole("button", { name: /유나메이트/ }).click();
  await expect(page.getByRole("textbox", { name: "닉네임", exact: true })).toHaveValue("유나메이트");
  await expect(summary).toHaveCount(0);
  await page.getByRole("button", { name: /민호FC/ }).click();
  await summary.click();
  await page.getByRole("button", { name: "영통 실내구장 즐겨찾기 해제" }).click();
  await expect(summary).toHaveCount(0);
  await page.goto(origin + "/create");
  await page.getByRole("button", { name: "지도에서 경기장 찾기" }).click();
  await expect(page.getByRole("dialog", { name: "경기장 찾기" })).toBeVisible();
  await expect(saved).toHaveCount(0);
});

test("manual selection rejects missing, placeholder and out-of-area coordinates", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("link", { name: "용병 모집", exact: true }).click();
  await page.getByRole("button", { name: "지도에서 경기장 찾기" }).click();
  const picker = page.getByRole("dialog", { name: "경기장 찾기" });
  await picker.getByLabel("경기장 이름").fill("모의 풋살장");
  await picker.getByLabel("경기장 주소").fill("경기도 수원시 영통구 모의로 75");
  await expect(picker.getByRole("button", { name: /구장 검색|주소로 찾기/ })).toHaveCount(0);
  const submit = picker.getByRole("button", { name: "직접 입력한 장소 선택" });
  for (const [lat, lng] of [["", ""], [String(cityCenter.lat), String(cityCenter.lng)], ["37.55", "126.98"]]) {
    await picker.getByLabel("위도", { exact: true }).fill(lat);
    await picker.getByLabel("경도", { exact: true }).fill(lng);
    await submit.click();
    await expect(picker.getByRole("alert")).toContainText("위도와 경도");
  }
  await fits(page);
  await picker.getByLabel("위도", { exact: true }).fill("37.272");
  await picker.getByLabel("경도", { exact: true }).fill("127.05");
  await submit.click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("button", { name: "구장 즐겨찾기" })).toBeVisible();
});

test.describe("phone navigation", () => {
  test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148" });
  test("a shared pin lists all times, includes results beyond page one and excludes legacy coordinates from routing", async ({ page }) => {
    const seed = createDemoSeed();
    const sample = seed.matches[0];
    seed.matches = Array.from({ length: 25 }, (_, i) => ({
      ...sample, id: "game-" + i, title: "모의 구장 " + i, lat: 37.25 + i / 1000,
    }));
    seed.matches.push(
      { ...seed.matches[24], id: "same-site", title: "마지막 구장 야간", start_at: new Date(Date.now() + 7200000).toISOString() },
      { ...sample, ...cityCenter, id: "old", title: "좌표 없는 구장" },
    );
    seed.participationRequests = [];
    await page.addInitScript(({ key, data }) => localStorage.setItem(key, data),
      { key: DEMO_STORAGE_KEY, data: JSON.stringify(seed) });
    await openDemo(page);
    await expect(page.getByText("모집 중 27건").filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(24);
    await page.getByRole("button", { name: "지도 보기", exact: true }).click();
    const venues = page.getByRole("combobox", { name: "경기장 선택" });
    await expect(venues.getByRole("option")).toHaveCount(26);
    await venues.selectOption("game-24");
    await expect(page.getByRole("article")).toHaveCount(2);
    await expect(page.getByText("이 위치에서 2경기 모집 중").filter({ visible: true })).toBeVisible();
    const route = page.getByRole("link", { name: "네이버 지도 길찾기" });
    await expect(route).toHaveAttribute("href", /^nmap:\/\/route\/car\?dlat=37\.274&dlng=127\.0315&/);
    await fits(page);
    await venues.selectOption("old");
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.getByRole("article")).toContainText("좌표 없는 구장");
    await expect(route).toHaveCount(0);
    await expect(page.getByRole("link", { name: "네이버 지도에서 보기" })).toBeVisible();
    await page.getByRole("article").click();
    await expect(page.getByRole("heading", { name: "좌표 없는 구장" })).toBeVisible();
    await expect(route).toHaveCount(0);
    await expect(page.getByRole("button", { name: /경기장 지도 보기|구장 즐겨찾기/ })).toHaveCount(0);
  });
});

test("rapid sport, sort and map actions preserve all three choices before a rerender", async ({page}) => {
  await openDemo(page);
  const football = page.getByRole("button", { name: "축구", exact: true });
  await expect(football).toBeEnabled();
  await football.evaluate(node => {
    const sort = document.querySelector<HTMLSelectElement>('select[aria-label="경기 정렬"]')!;
    const map = document.querySelector<HTMLButtonElement>('button[aria-label="지도 보기"]')!;
    (node as HTMLButtonElement).click();
    sort.value = "time";
    sort.dispatchEvent(new Event("change", { bubbles: true }));
    map.click();
  });
  await expect(football).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("combobox",{name:"경기 정렬"})).toHaveValue("time");
  const venues = page.getByRole("combobox",{name:"경기장 선택"});
  await expect(venues.getByRole("option")).toHaveCount(2);
});
