import { expect, test } from "@playwright/test";
import { feedQuery } from "@/components/feed/feed-query";
import { REGION_OPTIONS } from "@/lib/constants";
import { parseFeedContext } from "@/lib/context";
import { createDemoSeed } from "@/lib/demo-state/seed";
import { getFeedMatches, getMatchById, getTimeRecommendation, inRecommendedTime } from "@/lib/feed";
import type { Match } from "@/lib/types";

const friday = Date.parse("2027-01-01T18:00:00+09:00");
function rows(now: number, entries: Array<Partial<Match> & { id: string }>) {
  const source = createDemoSeed(now);
  source.matches = entries.map(overrides => ({
    ...source.matches[0],
    position_targets: [],
    total_slots: 2,
    remaining_slots: 2,
    start_at: new Date(now + 3_600_000).toISOString(),
    ...overrides,
  }));
  return source;
}

test("Friday and Saturday recommendations switch at 18:00 KST and preserve other games", () => {
  for (const now of [friday, friday + 86_400_000]) {
    const focus = getTimeRecommendation(now);
    expect(focus?.label).toBe("내일 오전");
    expect(getTimeRecommendation(now - 1)?.label).not.toBe("내일 오전");
    const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    expect(inRecommendedTime(at(12), focus)).toBe(true);
    expect(inRecommendedTime(at(18), focus)).toBe(false);
    const source = rows(now, [
      { id: "now", start_at: at(0) }, { id: "tonight", start_at: at(1) },
      { id: "tomorrow", start_at: at(14) }, { id: "later", start_at: at(19) },
    ]);
    const ids = (sort: "recommended" | "time") => getFeedMatches(source, parseFeedContext({}), sort, now).map(m => m.id);
    expect(ids("recommended")).toEqual(["tomorrow", "tonight", "later"]);
    expect(ids("time")).toEqual(["tonight", "tomorrow", "later"]);
    source.matches = source.matches.filter(m => m.id !== "tomorrow");
    expect(ids("recommended")).toEqual(["tonight", "later"]);
  }
});

test("weekday evening boost does not hide imminent last spots, the selected date or explicit sort", () => {
  const now = Date.parse("2027-01-04T10:00:00+09:00");
  const source = rows(now, [
    { id: "early" }, { id: "urgent", remaining_slots: 1 },
    { id: "evening", start_at: "2027-01-04T18:00:00+09:00" },
    { id: "next", start_at: "2027-01-05T12:00:00+09:00" },
  ]);
  const ids = (params: Record<string, string>) =>
    getFeedMatches(source, parseFeedContext(params), "recommended", now).map(m => m.id);
  expect(getTimeRecommendation(now)?.label).toBe("오늘 저녁");
  expect(ids({})).toEqual(["urgent", "evening", "early", "next"]);
  expect(ids({ date: "2027-01-05" })).toEqual(["next"]);
  expect(ids({ window: "now" })).toEqual(["urgent", "early"]);
});

test("each supported city is selectable, including Hwaseong for Dongtan, with no GPS in detail links", () => {
  const source = rows(friday, REGION_OPTIONS.map(region => ({ id: region.slug, region_slug: region.slug })));
  const cities = ["suwon", "hwaseong", "osan", "pyeongtaek", "anyang", "yongin", "ansan"];
  expect(getFeedMatches(source, parseFeedContext({}), "time", friday)).toHaveLength(cities.length);
  for (const region of cities) {
    const picked = parseFeedContext({ region, lat: "37.2", lng: "127" });
    const query = feedQuery(picked);
    expect(query).not.toMatch(/(lat|lng)=/);
    const restored = parseFeedContext(Object.fromEntries(new URLSearchParams(query)));
    const result = getFeedMatches(source, restored, "time", friday);
    expect(result.map(match => match.id)).toEqual([region]);
    if (region === "hwaseong") expect(result[0].region_label).toContain("동탄");
  }
  expect(parseFeedContext({ region: "unknown" }).regionSlug).toBeUndefined();
});

test("two seats means two people, never one person plus a team, with each application still individual", () => {
  const source = rows(friday, [
    { id: "single", remaining_slots: 1, team_fee: 50000, team_remaining: true },
    { id: "both", position_slots: { goalkeeper: 1, field: 1 }, position_remaining: { goalkeeper: 1, field: 1 } },
    { id: "team", remaining_slots: 0, team_fee: 0, team_remaining: true },
  ]);
  const context = parseFeedContext({ groupSize: "2", onlyLastSpot: "1", position: "field" });
  const restored = parseFeedContext(Object.fromEntries(new URLSearchParams(feedQuery(context))));
  expect(restored).toMatchObject({ groupSize: 2, onlyLastSpot: false, position: "field" });
  expect(getFeedMatches(source, restored, "time", friday).map(m => [m.id, m.max_group_size])).toEqual([["both", 1]]);
  const friends = getFeedMatches(source, parseFeedContext({ groupSize: "2" }), "time", friday);
  expect(friends.map(m => m.id)).toEqual(["both"]);
});

test("position filters respect remaining slots and legacy recruitment labels", () => {
  const source = rows(friday, [
    { id: "filled", total_slots: 3, position_slots: { goalkeeper: 1, field: 2 },
      position_remaining: { goalkeeper: 0, field: 2 }, position_targets: ["goalkeeper"] },
    { id: "legacy", position_targets: ["goalkeeper"] },
    { id: "open", position_slots: { goalkeeper: 1, field: 1 }, position_remaining: { goalkeeper: 1, field: 1 } },
  ]);
  const filtered = getFeedMatches(source, parseFeedContext({ position: "goalkeeper" }), "time", friday);
  expect(filtered.map(m => m.id)).toEqual(["legacy", "open"]);
});

test("team-only games stay open, use team fees and never appear as free player slots", () => {
  const source = rows(friday, [
    { id: "mixed", fee: 0, team_fee: 70000, team_remaining: true },
    { id: "full", fee: 0, remaining_slots: 0, team_fee: 50000, team_remaining: false },
    { id: "team", fee: 0, remaining_slots: 0, team_fee: 50000, team_remaining: true },
    { id: "players", fee: 9000, team_fee: 40000, team_remaining: false },
    { id: "held", on_hold: true, team_fee: 0, team_remaining: true },
  ]);
  const ids = (params: Record<string, string>) =>
    getFeedMatches(source, parseFeedContext(params), "fee", friday).map(m => m.id);
  expect(ids({})).toEqual(["mixed", "players", "team"]);
  expect(ids({ mode: "team" })).toEqual(["team", "mixed"]);
  expect(ids({ mode: "solo" })).toEqual(["mixed", "players"]);
  expect(ids({ maxFee: "0" })).toEqual(["mixed"]);
  expect(getMatchById(source, "team", friday)?.statusLabel).toBe("상대팀 모집");
  expect(getMatchById(source, "full", friday)?.statusLabel).toBe("마감");
});
