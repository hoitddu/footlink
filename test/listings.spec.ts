import { expect, test } from "@playwright/test";
import { createDemoSeed, DEMO_STORAGE_KEY } from "@/lib/demo-state/seed";
import { createMatch } from "@/lib/demo-state/store";
import { listingPreview, listingTemplate } from "@/lib/listing-template";
import { kstDateId, KST_DAY_MS } from "@/lib/kst";
import type { CreateMatchInput } from "@/lib/types";

const origin = "http://127.0.0.1:3100";
test.use({ viewport: { width: 320, height: 740 }, timezoneId: "Asia/Seoul" });

test("anonymous card lists the game, never the contact or stale availability", () => {
  const now = Date.parse("2027-01-01T13:25:00Z");
  const game = createDemoSeed(now).matches[0];
  const first = listingPreview(game, now);
  const second = listingPreview({ ...game, title: "다른 구장", start_at: "2027-01-02T11:00:00Z", fee: 0 }, now);
  expect(first.title).toContain(game.title);
  expect(first.description).toContain("9,000원");
  expect(second.title).toContain("20:00 · 다른 구장");
  expect(second.description).toContain("무료");
  expect(JSON.stringify(first)).not.toContain(game.contact_link);
  expect(JSON.stringify(first)).not.toContain(game.note);
  expect(JSON.stringify(first)).not.toContain(game.address);
  expect(JSON.stringify(first)).not.toContain(game.creator_profile_id);
  const generic = listingPreview(null, now);
  for (const patch of [{ on_hold: true }, { remaining_slots: 0 }, { title: "문의 010-0000-0000" },
    { venue_confirmed: false }, { start_at: new Date(now).toISOString() }, { status: "closed" as const }]) {
    expect(listingPreview({ ...game, ...patch }, now)).toEqual(generic);
  }
});

test("copy excludes contacts, names and notes, edit cannot overwrite a prior application", () => {
  const state = createDemoSeed(Date.now());
  const game = state.matches[0];
  const payload = JSON.stringify(listingTemplate(game));
  for (const value of [game.contact_link, game.note, game.creator_profile_id, "venue_verified", "remaining_slots"]) {
    expect(payload).not.toContain(value);
  }
  const input = { ...game, sport_type: "futsal" } satisfies CreateMatchInput;
  const edit = { id: game.id, version: 1 };
  expect(() => createMatch(state, input, edit)).toThrow("LISTING_LOCKED");
  state.currentProfileId = game.creator_profile_id;
  expect(() => createMatch(state, input, edit)).toThrow("LISTING_LOCKED");
});

test("dates, sport controls and links remain reachable at 320px", async ({page}) => {
  await page.goto(origin + "/home", { waitUntil: "networkidle" });
  for (const name of ["경기 날짜", "종목"]) {
    const group = page.getByRole("group", { name, exact: true });
    const sizes = await group.getByRole("button").evaluateAll(nodes => nodes.map(n => {
      const r = n.getBoundingClientRect();
      return r.height >= 44 && r.width >= 44 && r.left >= 0 && r.right <= innerWidth;
    }));
    expect(sizes).toHaveLength(name === "종목" ? 3 : 8);
    expect(sizes.every(Boolean)).toBe(true);
  }
  const card = page.getByRole("link").filter({ has: page.getByRole("article") }).first();
  await card.press("Enter");
  await expect(page.getByRole("heading", { name: "경기 상세" })).toBeVisible();
  await expect(page.getByText(/모집자가 예약 확인 · 운영자 대조 전/).filter({ visible: true })).toBeVisible();
});

test("host copies a past listing, confirms a new date, edits once and handles reconnect", async ({page, context}) => {
  const now = Date.now();
  const state = createDemoSeed(now);
  const past = { ...state.matches[0], id: "match-old-club", title: "수원 연습 구장",
    creator_profile_id: state.currentProfileId, start_at: new Date(now - KST_DAY_MS).toISOString(),
    status: "closed" as const, venue_verified: true,
  };
  state.matches.push(past);
  await page.addInitScript(({key, value}) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, value);
  }, { key: DEMO_STORAGE_KEY, value: JSON.stringify(state) });
  await page.goto(origin + "/create", { waitUntil: "networkidle" });
  await page.getByText("지난 모집 글 복사").filter({ visible: true }).click();
  await page.getByRole("link", { name: /수원 연습 구장/ }).click();
  await expect(page.getByText("지난 모집 조건을 불러왔어요").filter({ visible: true })).toBeVisible();
  const date = page.getByLabel("경기 날짜 선택", {exact:true});
  await expect(date).toHaveValue("");
  await date.fill(kstDateId(now + KST_DAY_MS));
  await page.getByLabel("경기 시작 시간 선택").fill("20:00");
  const confirm = page.getByRole("checkbox", { name: "구장 예약을 확인했습니다" });
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  const publish = page.getByRole("button", { name: "용병 모집하기" });
  await publish.click();
  const dialog = page.getByRole("dialog", { name: "모집 내용 확인" });
  await expect(dialog).not.toContainText(past.note);
  await expect(dialog).not.toContainText("운영자가 예약 내역 대조");
  await context.setOffline(true);
  const save = dialog.getByRole("button", { name: "모집 글 올리기" });
  await save.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("오프라인");
  await context.setOffline(false);
  await expect(page.getByText(/다시 연결됐어요/).filter({ visible: true })).toBeVisible();
  await publish.click();
  await save.click();
  const card = page.getByRole("article").filter({ hasText: past.title });
  await expect(card).toHaveCount(1);
  await card.getByRole("link", { name: "모집 글 수정" }).click();
  await expect(date).toHaveValue(kstDateId(now + KST_DAY_MS));
  await confirm.check();
  await page.getByRole("button", {name:"1인 참가비 늘리기"}).click();
  await page.getByRole("button", {name:"수정 내용 확인"}).click();
  await dialog.getByRole("button", {name:"수정 내용 저장"}).click();
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("10,000원");
});

test("manual venue entry accepts explicit pasted coordinates with providers disabled", async ({page}) => {
  await page.goto(origin + "/create", {waitUntil:"networkidle"});
  await page.getByRole("button", { name:"지도에서 경기장 찾기" }).click();
  await page.getByLabel("경기장 이름").fill("수원 연습 구장");
  await page.getByLabel("경기장 주소").fill("경기 수원시 영통구 연습로 12");
  await page.getByLabel("위도", {exact:true}).evaluate(input => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain","127.010000, 37.280000");
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles:true, cancelable:true }));
  });
  await expect(page.getByLabel("위도", {exact:true})).toHaveValue("37.28");
  await expect(page.getByLabel("경도", {exact:true})).toHaveValue("127.01");
  await page.getByRole("button", {name:"직접 입력한 장소 선택"}).click();
  await expect(page.getByRole("button", {name:/수원 연습 구장/})).toBeVisible();
});
