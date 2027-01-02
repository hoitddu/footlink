import { expect, test } from "@playwright/test";

import { initialRecruitment, recruitmentInput } from "@/components/create/recruitment-fields";
import { cleanVenue, readFavorites } from "@/lib/favorite-venues";
import { listingPreview, listingTemplate } from "@/lib/listing-template";
import { validateListing, validateParticipation } from "@/lib/listing-validation";
import { isMappableCoordinate } from "@/lib/naver-map-links";
import { parseLookup, parsePlaces } from "@/lib/naver-venues";
import type { CreateMatchInput, Match, RegionSlug, RequestRole } from "@/lib/types";
import { regionForAddress, venueRegion } from "@/lib/venue-regions";

const now = Date.parse("2027-01-02T13:00:00+09:00");
const listing: CreateMatchInput = {
  title: "테스트 코트", sport_type: "futsal", futsal_format: "6vs6", listing_type: "mercenary", mode: "solo",
  address: "경기도 화성시 동탄구 연습길 4", lat: 37.2, lng: 127.09, region_slug: "hwaseong",
  fee: 3000, total_slots: 3, remaining_slots: 3, min_group_size: 1, max_group_size: 1,
  position_targets: ["goalkeeper"], position_slots: { field: 2, goalkeeper: 1 },
  team_fee: 0, team_remaining: true,
  skill_level: "mid", start_at: "2027-01-02T20:00:00+09:00", duration_minutes: 120,
  venue_confirmed: true, setting: "outdoor", settlement: "onsite", venue_rules: "참가비 포함 항목 · 대관료\n구장 이용 · 풋살화",
  cancel_policy: "우천 취소", contact_type: "phone", contact_link: "010-0000-0000", note: "",
};
const game: Match = { ...listing, id: "sample", creator_profile_id: "host", status: "open" };

test("registration, address lookup, map and saved venues support the same cities", () => {
  const examples: [RegionSlug, string, number, number][] = [
    ["suwon", "수원시 영통구 연습로 1", 37.27, 127.07],
    ["hwaseong", "경기 화성시 동탄구 연습로 2", 37.20, 127.11],
    ["hwaseong", "동탄 연습동 3", 37.18, 127.12],
    ["hwaseong", "경기도 동탄구 연습동 3", 37.18, 127.12],
    ["osan", "경기도 오산시 연습동 4", 37.15, 127.08],
    ["pyeongtaek", "평택 연습로 5", 36.99, 127.11],
    ["anyang", "경기 안양시 동안구 연습길 6", 37.39, 126.96],
    ["yongin", "대한민국 경기도 용인시 처인구 연습길 7", 37.24, 127.32],
    ["ansan", "안산시 단원구 연습로 8", 37.32, 126.83],
  ];
  for (const [region_slug, address, lat, lng] of examples) {
    const venue = { name: listing.title, address, lat, lng };
    expect(venueRegion(venue)).toBe(region_slug);
    expect(isMappableCoordinate(lat, lng)).toBe(true);
    expect(readFavorites(JSON.stringify([venue]))).toEqual([venue]);
    expect(parseLookup({ kind: "address", query: address })).toBeTruthy();
    expect(parsePlaces("address", { status: "OK", addresses: [{ roadAddress: address, x: lng, y: lat }] })).toHaveLength(1);
    expect(validateListing({ ...listing, region_slug, address, lat, lng }, now)).toBeNull();
  }
  expect(parsePlaces("search", { items: [
    { title: "연습 1", address: "서울시 강남구 연습동 2", mapx: 1270000000, mapy: 375100000 },
    { title: "연습 2", address: "평택시 연습동 3", mapx: 1271100000, mapy: 369900000 },
  ] })).toMatchObject([{ name: "연습 2" }]);
  for (const malformed of ["수원역로 1", "경기도 화성로 2", "서울 동탄동 3", "동탄대로 1", "경기 오산시"]) {
    expect(regionForAddress(malformed)).toBeNull();
  }
  expect(validateListing({ ...listing, region_slug: "suwon" }, now)).toBeTruthy();
  expect(cleanVenue({ name: listing.title, address: listing.address, lat: 36.95, lng: 127.10 })).toBeNull();
});

test("copy restores targets and fees but resets all availability, including a free opponent", () => {
  const template = listingTemplate({ ...game, remaining_slots: 0, position_remaining: { field: 0, goalkeeper: 0 }, team_remaining: false });
  const draft = initialRecruitment(template);
  expect(draft.audience).toBe("both");
  const fields = recruitmentInput(draft);
  expect(fields).toMatchObject({
    total_slots: 3, remaining_slots: 3, position_targets: ["goalkeeper"], position_slots: listing.position_slots,
    position_remaining: listing.position_slots, fee: 3000, team_fee: 0, team_remaining: true,
  });
  expect(validateListing({ ...listing, ...fields }, now)).toBeNull();
  const personal = recruitmentInput({ ...draft, audience: "players", personalFee: "0" });
  expect(personal).toMatchObject({ fee: 0, team_fee: null, team_remaining: false, total_slots: 3 });
  const opponent = recruitmentInput({ ...draft, audience: "team", teamFee: "35,500" });
  expect(opponent).toMatchObject({ total_slots: 0, position_slots: {}, position_targets: [], fee: 0, team_fee: 35500 });
  expect(validateListing({ ...listing, ...opponent }, now)).toBeNull();
  expect(listingPreview({ ...game, ...opponent }, now).description).toContain("팀당 35,500원");
  expect(listingPreview({ ...game, ...opponent }, now).description).not.toMatch(/무료|개인 0명/);
  expect(listingPreview({ ...game, ...opponent, team_remaining: false }, now)).toEqual(listingPreview(null, now));
  expect(initialRecruitment(listingTemplate({ ...game, ...opponent })).audience).toBe("team");
});

test("only consistent sport, role, amount and vacancy combinations are accepted", () => {
  for (const patch of [
    { position_slots: { field: 0, goalkeeper: 3 } }, { position_slots: { goalkeeper: 2 } },
    { position_slots: { field: 1.5, goalkeeper: 1.5 } }, { position_remaining: { field: 1, goalkeeper: 1 } },
    { position_slots: { defense: 2, goalkeeper: 1 } }, { team_fee: null, team_remaining: true },
    { team_fee: -1 }, { team_fee: 2.5 }, { team_remaining: false },
    { total_slots: 0, remaining_slots: 0, position_targets: [], position_slots: {}, team_fee: null, team_remaining: false },
    { sport_type: "soccer" as const, futsal_format: null },
  ]) expect(validateListing({ ...listing, ...patch }, now)).toBeTruthy();
  expect(validateListing({ ...listing, sport_type: "soccer", futsal_format: null,
    position_slots: { defense: 2, goalkeeper: 1 }, position_targets: ["goalkeeper", "defense"] }, now)).toBeNull();
  for (const teamFee of ["", "-10", "1.2", "1e4", "10,3", "2147483648"]) {
    const fields = recruitmentInput({ ...initialRecruitment(), audience: "team", teamFee });
    expect(validateListing({ ...listing, ...fields }, now)).toBeTruthy();
  }
  const request = { matchId: "m", message: "", requestedCount: 1 };
  expect(validateParticipation({ ...request, requestRole: "team" })).toBeNull();
  expect(validateParticipation({ ...request, requestRole: "unknown" as RequestRole })).toBeTruthy();
});

test("narrow form keeps each fee separate, resets positions on sport change and reviews only active roles", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("http://127.0.0.1:3100/create", { waitUntil: "networkidle" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("지도에서 경기장 찾기").click();
  await page.getByLabel("경기장 이름").fill(listing.title);
  await page.getByLabel("경기장 주소").fill(listing.address);
  await page.getByLabel("위도", { exact: true }).fill(String(listing.lat));
  await page.getByLabel("경도", { exact: true }).fill(String(listing.lng));
  await button("직접 입력한 장소 선택").click();
  await button("실외").click();
  await page.getByRole("checkbox", { name: "구장 예약을 확인했습니다" }).check();
  await button("둘 다").click();
  await button("포지션별 모집").click();
  await button("필드 늘리기").click();
  await button("축구").click();
  await expect(button("필드 늘리기")).toHaveCount(0);
  await button("수비 늘리기").click();
  await button("골키퍼 늘리기").click();
  await page.getByRole("group", { name: "1인 참가비", exact: true }).getByRole("button", { name: "무료" }).click();
  await page.getByLabel("상대팀 참가비 (1팀) 직접 입력").fill("35,500");
  await expect(page.getByLabel("1인 참가비 직접 입력")).toHaveValue("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await button("개인·상대팀 모집하기").click();
  const dialog = page.getByRole("dialog", { name: "모집 내용 확인" });
  await expect(dialog).toContainText("수비 1명 · 골키퍼 1명");
  await expect(dialog).toContainText("35,500원");
  await expect(dialog).toContainText("무료");
  await button("수정하기").click();
  await button("상대팀만").click();
  await button("상대팀 모집하기").click();
  await expect(dialog).toContainText("상대팀 1팀 모집");
  await expect(dialog).not.toContainText("골키퍼");
  await expect(dialog).not.toContainText("1인 참가비");
});
