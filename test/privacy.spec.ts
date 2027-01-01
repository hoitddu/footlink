import { expect, test } from "@playwright/test";
import { createDemoSeed } from "@/lib/demo-state/seed";
import { parseFeedContext } from "@/lib/context";
import { getFeedMatches } from "@/lib/feed";
import { createAppStateSnapshot } from "@/lib/repositories/snapshots";
import { MATCH_ACTIVITY_SELECT, MATCH_CREATE_RETURN_SELECT, MATCH_DETAIL_SELECT, MATCH_FEED_SELECT, PROFILE_DETAIL_SELECT } from "@/lib/supabase/selects";
import { formatTimeRange } from "@/lib/utils";

test("public projections omit profile settings and listing contacts", () => {
  expect(PROFILE_DETAIL_SELECT).not.toMatch(/auth_user_id|phone|open_chat_link|preferred_regions/);
  for (const columns of [MATCH_FEED_SELECT, MATCH_DETAIL_SELECT, MATCH_ACTIVITY_SELECT, MATCH_CREATE_RETURN_SELECT]) {
    expect(columns).not.toContain("contact_link");
  }
  const seed = createDemoSeed();
  const snapshot = createAppStateSnapshot({ ...seed, currentProfile: seed.profiles[0] });
  for (const profile of snapshot.profiles) {
    expect(profile).not.toHaveProperty("phone_number");
    expect(profile).not.toHaveProperty("open_chat_link");
    expect(profile).not.toHaveProperty("auth_user_id");
  }
  expect(snapshot.matches.every((item) => item.contact_link === "")).toBe(true);
});

test("snapshots only reveal a release flag to the requester before kickoff", () => {
  const seed = createDemoSeed();
  const match = seed.matches[0];
  const request = { ...seed.participationRequests[0], status: "confirmed" as const, accepted_contact_link: "01012345678", contact_released: true };
  const viewer = seed.profiles.find((profile) => profile.id === request.requester_profile_id)!;
  const host = seed.profiles.find((profile) => profile.id === match.creator_profile_id)!;
  const base = { currentProfile: viewer, matches: [match], requests: [request] };
  const result = createAppStateSnapshot(base);
  expect(result.participationRequests[0]).toMatchObject({ accepted_contact_link: null, contact_released: true });
  expect(JSON.stringify(result)).not.toContain(request.accepted_contact_link);
  expect(createAppStateSnapshot({ ...base, currentProfile: host }).participationRequests[0]).toMatchObject({ accepted_contact_link: null, contact_released: false });
  expect(createAppStateSnapshot({ ...base, currentProfile: null }).participationRequests).toHaveLength(0);
  for (const status of ["pending", "rejected", "expired", "withdrawn"] as const) {
    const result = createAppStateSnapshot({ ...base, requests: [{ ...request, status }] });
    expect(result.participationRequests[0]).toMatchObject({ accepted_contact_link: null, contact_released: false });
  }
  for (const changed of [{ status: "closed" as const }, { creator_profile_id: "another" }, { start_at: new Date(0).toISOString() }]) {
    const result = createAppStateSnapshot({ ...base, matches: [{ ...match, ...changed }] });
    expect(result.participationRequests[0]).toMatchObject({ accepted_contact_link: null, contact_released: false });
  }
});

test("KST evening starts at 18:00 and manual addresses sort behind known venues", () => {
  const now = Date.parse("2027-01-01T07:00:00Z");
  const source = createDemoSeed(now);
  const game = source.matches[0];
  source.matches = ["17:59", "18:00", "20:20"].map((time) => ({
    ...game, id: time, start_at: `2027-01-01T${time}:00+09:00`,
    ...(time === "18:00" ? { lat: 37.2636, lng: 127.0286 } : {}),
  }));
  expect(getFeedMatches(source, parseFeedContext({ evening: "1" }), "distance", now)
    .map((row) => row.id)).toEqual(["20:20", "18:00"]);
  expect(formatTimeRange("2027-01-01T23:30:00+09:00", 120)).toContain("다음 날 01:30");
});

test("an expired request has a distinct, readable notification and no contact", async () => {
  const { deriveNotificationsFromRequests } = await import("@/lib/repositories/snapshots");
  const seed = createDemoSeed();
  const expired = { ...seed.participationRequests[0], status: "expired" as const };
  const items = deriveNotificationsFromRequests(expired.requester_profile_id, seed.matches, [expired], seed.profiles);
  expect(items).toHaveLength(1);
  expect(items[0].kind).toBe("request_expired");
  expect(items[0].id).toBe("expired-" + expired.id);
  expect(items[0].body).not.toContain(seed.matches[0].contact_link);
});
