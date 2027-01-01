// Run only against a local demo with the two Naver feature flags and the placeholder client ID.
// All browser traffic is intercepted before navigation. No provider token, API or real account is used.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { expect } from "@playwright/test";

const origin = "http://127.0.0.1:3100";
const address = "경기도 수원시 영통구 연습로 21";
const errors = [];
const browser = await chromium.launch({ executablePath: process.env.LOCAL_CHROMIUM || undefined });
const fixture = { id: "venue", name: "가상 구장", address, lat: 37.25245, lng: 127.07 };

function mockSdk() {
  class LatLng {
    constructor(lat, lng) { this.lat = () => lat; this.lng = () => lng; }
  }
  class Map {
    constructor(el) {
      this.el = el;
      this.pick = document.createElement("button");
      this.pick.type = "button";
      this.pick.textContent = "테스트 위치 지정";
      this.pick.onclick = () => this.click?.({ coord: new LatLng(37.2712, 127.0417) });
      el.append(this.pick);
    }
    setCenter(center) { this.el.dataset.latitude = center.lat(); }
    setZoom(zoom) { this.el.dataset.zoom = zoom; }
    fitBounds(coords) { this.el.dataset.bounds = coords.length; }
    destroy() { this.el.replaceChildren(); }
  }
  class Marker {
    constructor({ map, title, icon, clickable }) {
      this.el = document.createElement("button");
      this.el.type = "button";
      this.el.dataset.pin = title;
      this.el.append(icon.content);
      this.el.disabled = !clickable;
      this.el.onclick = () => this.click?.();
      map.el.append(this.el);
    }
    setMap() { this.el.remove(); }
  }
  const Event = {
    addListener(target, type, fn) { target[type] = fn; return { target, type }; },
    removeListener({ target, type }) { delete target[type]; },
  };
  window.naver = { maps: { Map, LatLng, Marker, Event } };
  window.footlinkMapReady();
}

async function run(scenario) {
  const context = await browser.newContext({
    timezoneId: "Asia/Seoul", viewport: { width: 390, height: 844 }, serviceWorkers: "block",
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  });
  let loads = 0;
  const lookups = [];
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname === "/api/venues") {
      const input = request.postDataJSON();
      lookups.push(input);
      const place = input.kind === "search" ? fixture : { ...fixture, name: address, lat: 37.2512 };
      return route.fulfill({ json: { places: [place] } });
    }
    if (url.origin === origin) return route.continue();
    if (url.origin === "https://oapi.map.naver.com" && url.pathname === "/openapi/v3/maps.js" &&
      url.searchParams.get("ncpKeyId") === "local-map-test") {
      loads++;
      if (scenario === "network" && loads === 1) return route.abort();
      return route.fulfill({ contentType: "application/javascript", body: scenario === "denied"
        ? "window.navermap_authFailure();" : "(" + mockSdk.toString() + ")();" });
    }
    errors.push("Blocked unexpected request: " + url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", e => errors.push(e.message));
  const button = name => page.getByRole("button", { name, exact: true });
  const field = label => page.getByLabel(label, { exact: true });
  const pins = page.locator("[data-pin]");
  try {
    await page.goto(origin + "/home");
    await page.getByText("미리보기용 예시 경기입니다.").filter({ visible: true }).waitFor();
    await page.getByRole("article").first().waitFor();
    assert.equal(loads, 0);
    if (scenario === "empty") {
      await page.getByRole("group", { name: "경기 날짜" }).getByRole("button").last().click();
      await page.getByRole("heading", { name: "이 조건에 맞는 경기가 없어요" }).waitFor();
      assert.equal(loads, 0);
      await button("지도 보기").click();
      const area = page.getByRole("region", { name: "수원 모집 경기 지도" });
      await area.scrollIntoViewIfNeeded();
      await area.getByRole("button", { name: "테스트 위치 지정" }).waitFor();
      assert.equal(loads, 1);
      await expect(pins).toHaveCount(0);
      await expect(page.getByRole("combobox", { name: "경기장 선택" })).toHaveCount(0);
      await button("전체 경기 보기").click();
      await pins.first().waitFor();
      await button("목록 보기").click();
      await expect(area).toHaveCount(0);
      assert.equal(loads, 1);
      console.log("PASS empty map shows Suwon without pins, then restores matches and list");
      return;
    }
    await button("지도 보기").click();
    await page.getByRole("region", { name: "수원 모집 경기 지도" }).scrollIntoViewIfNeeded();
    const select = page.getByRole("combobox", { name: "경기장 선택" });
    if (scenario !== "normal") {
      await page.getByText("지금은 지도를 표시할 수 없어요.").waitFor();
      await expect(select).toBeVisible();
      await expect(button("주소 복사")).toBeVisible();
      if (scenario === "network") {
        await button("지도 다시 불러오기").click();
        await pins.first().waitFor();
        assert.equal(loads, 2);
      }
      console.log("PASS Naver map " + scenario + " fallback");
      return;
    }
    await pins.nth(1).waitFor();
    const count = await pins.count();
    await expect(page.locator("[data-bounds]")).toHaveAttribute("data-bounds", String(count));
    const second = await select.locator("option").nth(1).getAttribute("value");
    assert.ok(second);
    await pins.nth(1).click();
    await expect(select).toHaveValue(second);
    await expect(page.getByRole("link", { name: "네이버 지도 길찾기" })).toHaveAttribute("href", /^nmap:\/\/route\/car\?/);
    await page.getByRole("article").first().click();
    await page.waitForURL(url => url.pathname === "/match/" + second);
    await button("경기장 지도 보기").click();
    await page.getByRole("region", { name: / 위치$/ }).scrollIntoViewIfNeeded();
    await expect(pins).toHaveCount(1);
    await expect(page.locator("[data-zoom]")).toHaveAttribute("data-zoom", "16");
    assert.equal(loads, 1);
    console.log("PASS lazy shared SDK, grouped pins, match selection, detail and mobile directions");

    await page.getByRole("link", { name: "홈으로 돌아가기" }).click();
    await page.getByRole("link", { name: "용병 모집", exact: true }).click();
    await button("지도에서 경기장 찾기").click();
    const sheet = page.getByRole("dialog", { name: "경기장 찾기" });
    await sheet.getByRole("region", { name: "경기장 위치 선택" }).scrollIntoViewIfNeeded();
    await field("경기장 이름").fill("테스트 경기장");
    await button("구장 검색").click();
    await sheet.getByRole("button", { name: /가상 구장/ }).click();
    await expect(pins).toHaveCount(1);
    await expect(field("위도")).toHaveValue("");
    await expect(field("경기장 주소")).toHaveValue("");
    await button("이 경기장 선택").click();
    await expect(sheet.getByRole("alert")).toBeVisible();
    await button("테스트 위치 지정").click();
    await expect(field("위도")).toHaveValue("37.2712");
    await expect(field("경도")).toHaveValue("127.0417");
    await field("경기장 주소").fill(address);
    await button("주소로 찾기").click();
    await sheet.getByRole("button", { name: address, exact: true }).click();
    await expect(field("위도")).toHaveValue("37.2512");
    await field("경기장 주소").fill(address + " A");
    await expect(field("위도")).toHaveValue("");
    await field("경기장 주소").fill(address);
    await button("테스트 위치 지정").click();
    await button("이 경기장 선택").click();
    await expect(sheet).toBeHidden();
    await button("실내").click();
    const confirm = page.getByRole("checkbox", { name: "구장 예약을 확인했습니다" });
    await expect(confirm).not.toBeChecked();
    await confirm.check();
    await button("용병 모집하기").click();
    await page.getByRole("dialog", { name: "모집 내용 확인" }).getByRole("button", { name: "모집 글 올리기" }).click();
    await page.getByRole("article").filter({ hasText: "테스트 경기장" }).waitFor();
    assert.deepEqual(lookups, [{ kind: "search", query: "테스트 경기장" }, { kind: "address", query: address }]);
    console.log("PASS preview isolation, pin placement, address invalidation and confirmed demo listing");
  } finally {
    await context.close();
  }
}

try {
  for (const scenario of ["normal", "empty", "network", "denied"]) await run(scenario);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
