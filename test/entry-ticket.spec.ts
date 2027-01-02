import { expect, test } from "@playwright/test";
import { kickoffLabel, matchSummary, nextTicket, ticketCounts } from "@/lib/entry-ticket";
import type { Match } from "@/lib/types";

const now = Date.parse("2027-01-01T19:30:00+09:00");
const publicFields = {
  id: "match-b",
  title: "영통 풋살파크",
  sport_type: "futsal",
  setting: "indoor",
  futsal_format: "5vs5",
  skill_level: "low",
  start_at: "2027-01-01T20:00:00+09:00",
  remaining_slots: 2,
  fee: 10000,
} as const;

const game: Match = {
  ...publicFields,
  status: "open",
  region_slug: "suwon",
  listing_type: "mercenary",
  creator_profile_id: "private-host-id",
  address: "수원시 영통구 비공개 주소",
  lat: 37.25,
  lng: 127.06,
  contact_type: "phone",
  contact_link: "010-0000-0000",
  note: "private note",
  mode: "solo",
  position_targets: [],
  duration_minutes: 90,
  total_slots: 3,
  min_group_size: 1,
  max_group_size: 1,
};

test("the landing ticket exposes only allowlisted public fields, even for enriched feed rows", () => {
  const enriched = { ...game, organizer: { nickname: "private" }, distanceKm: 1.2 };
  expect(nextTicket([enriched], now)).toStrictEqual(publicFields);
});

test("home filter counts use only eligible listings and never include host, venue, contact or participant data", () => {
  const items = [game, { ...game, remaining_slots: 0, team_remaining: true },
    { ...game, remaining_slots: 0 }, { ...game, on_hold: true },
    { ...game, start_at: "2027-01-07T15:00:00Z" }];
  const row = { region_slug: "suwon", start_at: game.start_at, sport_type: "futsal" };
  expect(ticketCounts(items, now)).toStrictEqual([
    { ...row, remaining_slots: 2, team_remaining: false },
    { ...row, remaining_slots: 0, team_remaining: true },
  ]);
});

test("only open regional recruitment listings with available places qualify", () => {
  const excluded: Partial<Match>[] = [
    { on_hold: true }, { status: "matched" }, { status: "closed" }, { status: "cancelled" },
    { listing_type: "partial_join" }, { listing_type: "team_match" },
    { remaining_slots: 0 }, { remaining_slots: -1 },
    { region_slug: "seoul" as Match["region_slug"] },
    { start_at: "bad-date" },
  ];
  const unavailable = excluded.map((change, i) => ({ ...game, id: "excluded-" + i, ...change }));
  expect(nextTicket([], now)).toBeNull();
  expect(nextTicket(unavailable, now)).toBeNull();
  expect(nextTicket([...unavailable, game], now)).toStrictEqual(publicFields);
});

test("the seven Korean calendar days exclude now and the eighth midnight", () => {
  const at = (start_at: string) => nextTicket([{ ...game, start_at }], now);
  expect(at("2027-01-01T10:29:59.999Z")).toBeNull();
  expect(at("2027-01-01T10:30:00Z")).toBeNull();
  expect(at("2027-01-01T10:30:00.001Z")?.id).toBe(game.id);
  expect(at("2027-01-07T14:59:59.999Z")?.id).toBe(game.id);
  expect(at("2027-01-07T15:00:00Z")).toBeNull();
});

test("earliest kickoff wins and equal instants use the smaller ID in either feed order", () => {
  const later = { ...game, id: "match-0", start_at: "2027-01-01T11:01:00Z" };
  const tied = { ...game, id: "match-a", start_at: "2027-01-01T11:00:00Z" };
  expect(nextTicket([later, game, tied], now)?.id).toBe(tied.id);
  expect(nextTicket([tied, game, later], now)?.id).toBe(tied.id);
});

test("invalid ticket data and contact details in a public title fail closed", () => {
  const invalid = [
    { id: "" }, { title: "  " }, { fee: -1 }, { fee: NaN }, { fee: Infinity },
    { title: "풋살 010-1234-5678" }, { title: "연락 ０１０１２３４５６７８" },
    { title: "user@example.invalid" }, { title: "문의 open.kakao.com/o/example" },
  ];
  for (const change of invalid) {
    expect(() => nextTicket([{ ...game, ...change }], now)).toThrow("INVALID_TICKET");
  }
});

test("kickoff labels change at Korean midnight even across the new year", () => {
  const beforeNewYear = Date.parse("2026-12-31T14:30:00Z");
  expect(kickoffLabel("2026-12-31T14:59:00Z", beforeNewYear)).toBe("오늘 23:59");
  expect(kickoffLabel("2026-12-31T15:00:00Z", beforeNewYear)).toBe("내일 00:00");
  expect(kickoffLabel("2027-01-01T15:15:00Z", beforeNewYear)).toMatch(/^1\.\s*2\.\s*\(토\) 00:15$/);
});

test("summaries distinguish free and paid games and omit futsal formats for soccer", () => {
  expect(matchSummary(game)).toBe("실내 · 5대5 · 초급 · 1인 10,000원");
  const free = { ...game, sport_type: "soccer", setting: "outdoor", fee: 0 } as const;
  expect(nextTicket([free], now)?.fee).toBe(0);
  expect(matchSummary(free)).toBe("실외 · 초급 · 무료");
  expect(matchSummary({ ...free, setting: undefined })).toBe("초급 · 무료");
});
