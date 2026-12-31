import { expect, test, type Page } from "@playwright/test";

// Run on the local demo build only. These tests must not create records on a live project.
const origin = "http://127.0.0.1:3100";
test.use({ timezoneId: "Asia/Seoul", viewport: { width: 390, height: 844 } });

async function enterDemo(page: Page) {
  await page.goto(origin);
  await page.getByRole("link", { name: "경기 찾기", exact: true }).click();
  await expect(page.getByText("미리보기용 예시 경기입니다.")).toBeVisible();
  await expect(page.getByRole("group", { name: "경기 날짜" }).getByRole("button")).toHaveCount(8);
}

test("entry needs neither storage nor location and all seven dates fit", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 320, height: 620 });
  await page.addInitScript(() => {
    for (const key of ["sessionStorage", "localStorage"]) {
      Object.defineProperty(window, key, { get() { throw new Error("Storage blocked"); } });
    }
    Object.defineProperty(navigator, "geolocation", { value: undefined });
  });
  await enterDemo(page);
  const dates = page.getByRole("group", { name: "경기 날짜" }).getByRole("button");
  await expect(dates.last()).toBeInViewport({ ratio: 1 });
  await dates.last().click();
  await expect(page.getByText("이 조건에 맞는 경기가 없어요")).toBeVisible();
  await page.getByRole("button", { name: "전체 경기 보기" }).click();
  await expect(page.getByRole("article").first()).toBeVisible();
  await page.getByLabel("경기 정렬").selectOption("distance");
  await page.getByRole("button", { name: "내 위치 사용" }).click();
  await expect(page.getByText(/위치를 확인하지 못해/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("sport selection persists on reload and GPS is not included in links", async ({ page, context }) => {
  await context.setGeolocation({ latitude: 37.25, longitude: 127.04 });
  await context.grantPermissions(["geolocation"]);
  await enterDemo(page);
  await page.getByRole("button", { name: "축구", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "축구", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("경기 정렬").selectOption("distance");
  await page.getByRole("button", { name: "내 위치 사용" }).click();
  await expect(page.getByRole("button", { name: "위치 사용 끄기" })).toBeVisible();
  await page.getByRole("article").first().click();
  await expect(page.getByRole("heading", { name: "경기 상세" })).toBeVisible();
  expect(page.url()).not.toMatch(/[?&](lat|lng)=/);
  // The default demo player is also the organizer of this soccer match.
  await expect(page.getByRole("link", { name: "내 모집 보기" })).toBeVisible();
  await page.getByRole("link", { name: "홈으로 돌아가기" }).click();
  await page.getByRole("link", { name: "프로필" }).click();
  await page.getByRole("button", { name: /유나메이트/ }).click();
  await expect(page.getByLabel("닉네임")).toHaveValue("유나메이트");
  await page.getByRole("link", { name: "경기 찾기" }).click();
  await page.getByRole("article").filter({ hasText: "영통 실내구장" }).click();
  await page.getByRole("button", { name: "참여 요청", exact: true }).click();
  await expect(page.getByText("참여 요청을 전송했어요")).toBeVisible();
});

test("organizer can enter a Suwon venue and see the demo listing", async ({ page }) => {
  await enterDemo(page);
  await page.getByRole("link", { name: "용병 모집", exact: true }).click();
  await page.getByRole("button", { name: "지도에서 경기장 찾기" }).click();
  await page.getByLabel("경기장 이름").fill("테스트 풋살장");
  await page.getByLabel("경기장 주소").fill("경기도 수원시 테스트로");
  await page.getByRole("button", { name: "직접 입력한 장소 선택" }).click();
  await page.getByRole("button", { name: "용병 모집하기" }).click();
  await expect(page).toHaveURL(/activity\?tab=listings/);
  await expect(page.getByRole("article").filter({ hasText: "테스트 풋살장" })).toBeVisible();
});
