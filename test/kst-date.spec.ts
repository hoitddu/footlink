import { expect, test } from "@playwright/test";

import { parseFeedContext } from "@/lib/context";
import { getFeedMatches, getFeedSections } from "@/lib/feed";
import { kstDateId, kstStartOfDay, kstWeekday } from "@/lib/kst";
import { createDemoSeed } from "@/lib/demo-state/seed";

// Run these pure tests in any time zone, without a browser, server or Supabase.
const newYear = Date.parse("2026-12-31T15:00:00Z");
const referenceNow = newYear + 5 * 60_000;

function games(starts: string[], params: Record<string, string | undefined>, now = referenceNow) {
  const source = createDemoSeed(now);
  source.matches = starts.map((start_at) => ({
    ...source.matches[0],
    id: start_at,
    start_at,
    remaining_slots: 2,
  }));
  return getFeedMatches(source, parseFeedContext(params), "time", now);
}

test("midnight changes the Korean calendar day and weekday together", () => {
  expect(kstDateId(newYear - 1)).toBe("2026-12-31");
  expect(kstDateId(newYear)).toBe("2027-01-01");
  expect(kstStartOfDay(referenceNow)).toBe(newYear);
  expect(kstWeekday(referenceNow)).toBe(5);
  expect(kstWeekday(Date.parse("2027-01-02T15:00:00Z"))).toBe(0);
});

test("invalid date filters are ignored and both sports are visible by default", () => {
  for (const date of ["bad", "2027-02-29", "2027-04-31", "2027-13-01", "2027-1-2"]) {
    const context = parseFeedContext({ date, dateLabel: "invalid", sport: "bad" });
    expect(context.selectedDateFrom).toBeUndefined();
    expect(context.selectedDateTo).toBeUndefined();
    expect(context.selectedDateLabel).toBeUndefined();
    expect(context.sport).toBe("all");
  }
  expect(parseFeedContext({ date: "2028-02-29" }).selectedDateFrom).toBe("2028-02-29");
  const source = createDemoSeed(referenceNow);
  const all = getFeedMatches(source, parseFeedContext({}), "time", referenceNow);
  expect(new Set(all.map((match) => match.sport_type))).toEqual(new Set(["soccer", "futsal"]));
  const soccer = getFeedMatches(source, parseFeedContext({ sport: "soccer" }), "time", referenceNow);
  expect(soccer.map((match) => match.id)).toEqual(
    all.filter((match) => match.sport_type === "soccer").map((match) => match.id),
  );
});

test("selected day and today both exclude matches at or before now and next midnight", () => {
  const starts = [
    "2026-12-31T15:00:00Z",
    "2026-12-31T15:05:00Z",
    "2026-12-31T15:05:00.001Z",
    "2027-01-01T14:59:59.999Z",
    "2027-01-01T15:00:00Z",
  ];
  for (const params of [{ date: "2027-01-01" }, { window: "today" }] as const) {
    const matches = games(starts, params);
    expect(matches.map((match) => match.id)).toEqual(starts.slice(2, 4));
    expect(matches[1].urgencyLevel).toBe("today");
    expect(getFeedSections(matches, referenceNow).laterToday).toEqual([matches[1]]);
  }
  expect(games(starts, { window: "tomorrow" }).map((match) => match.id)).toEqual([starts[4]]);
});

test("the seventh Korean day is included until midnight", () => {
  const starts = ["2027-01-07T23:59:59.999+09:00", "2027-01-08T00:00:00+09:00"];
  expect(games(starts, {}).map((match) => match.id)).toEqual([starts[0]]);
});

test("the weekend spans Saturday and Sunday in Korea and never revives past matches", () => {
  const starts = [
    "2027-01-01T23:59:59+09:00",
    "2027-01-02T00:00:00+09:00",
    "2027-01-03T23:59:59+09:00",
    "2027-01-04T00:00:00+09:00",
  ];
  const weekend = { window: "weekend" };
  expect(games(starts, weekend).map((match) => match.id)).toEqual(starts.slice(1, 3));
  const sunday = Date.parse("2027-01-03T00:00:01+09:00");
  expect(games(starts, weekend, sunday).map((match) => match.id)).toEqual([starts[2]]);
});
