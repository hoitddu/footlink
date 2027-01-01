import { expect, test } from "@playwright/test";

import { buildContactActions, getContactError, normalizeContactValue } from "@/lib/contact";
import { createDemoSeed } from "@/lib/demo-state/seed";
import { getParticipationContactActions } from "@/lib/demo-state/selectors";
import {
  acceptParticipation,
  cancelMatch,
  cancelParticipationConfirmation,
  confirmParticipation,
  createMatch,
  requestCancellation,
  submitParticipation,
  switchProfile,
  withdrawParticipation,
} from "@/lib/demo-state/store";
import { canViewSharedContact } from "@/lib/shared-contact";
import {
  assertRequestAction,
  MAX_NOTE_LENGTH,
  validateListing,
  validateListingStart,
  validateParticipation,
  validateProfile,
} from "@/lib/listing-validation";
import type { CreateMatchInput, UpdateProfileInput } from "@/lib/types";

const now = Date.parse("2027-01-01T00:05:00+09:00");
const listing: CreateMatchInput = {
  title: "영통 풋살장",
  address: "경기 수원시 영통구",
  region_slug: "suwon",
  lat: 37.2524,
  lng: 127.0718,
  mode: "solo",
  listing_type: "mercenary",
  sport_type: "futsal",
  futsal_format: "5vs5",
  skill_level: "mid",
  position_targets: [],
  start_at: "2027-01-01T19:00:00+09:00",
  duration_minutes: 120,
  total_slots: 1,
  remaining_slots: 1,
  min_group_size: 1,
  max_group_size: 1,
  fee: 0,
  note: "",
  contact_type: "openchat",
  contact_link: "https://open.kakao.com/o/demoRoom",
};

test("only valid Korean mobiles produce call and SMS actions, without truncation", () => {
  for (const value of ["01012345678", "010-1234-5678", "+82 10 1234 5678"]) {
    expect(getContactError("phone", value)).toBeNull();
    expect(buildContactActions("phone", value).map(({ href }) => href))
      .toEqual(["tel:01012345678", "sms:01012345678"]);
  }
  for (const value of ["", "0101234", "010123456789", "0212345678", "010-1234-AB5678"]) {
    expect(getContactError("phone", value)).toBeTruthy();
    expect(buildContactActions("phone", value)).toEqual([]);
  }
});

test("only HTTPS Kakao open chat invitations create links", () => {
  expect(normalizeContactValue("openchat", `  ${listing.contact_link}  `)).toBe(listing.contact_link);
  expect(buildContactActions("openchat", listing.contact_link)).toMatchObject([{ href: listing.contact_link }]);
  for (const value of [
    "http://open.kakao.com/o/test", "https://open.kakao.com/o/", "https://open.kakao.com/",
    "https://other.example/o/abc", "https://open.kakao.com.example/o/test", "not a link",
  ]) {
    expect(getContactError("openchat", value)).toBeTruthy();
    expect(buildContactActions("openchat", value)).toEqual([]);
  }
});

test("contacts are optional on profiles and required for hosts", () => {
  const profile: UpdateProfileInput = {
    nickname: "영통회원", age: 20, preferred_regions: ["수원"], skill_level: "mid",
  };
  expect(validateProfile(profile)).toBeNull();
  expect(validateProfile({ ...profile, nickname: " " })).toBeTruthy();
  expect(validateProfile({ ...profile, age: 0 })).toBeTruthy();
  expect(validateProfile({ ...profile, open_chat_link: "wrong" })).toBeTruthy();
  expect(validateProfile({ ...profile, phone_number: "010123" })).toBeTruthy();
  expect(validateListing({ ...listing, contact_link: "" }, now)).toBeTruthy();
  expect(validateListing({ ...listing, contact_type: "request_only" }, now)).toBeTruthy();
});

test("listing dates use the same seven Korean calendar days as the feed", () => {
  expect(validateListingStart("2027-01-07T23:59:59.999+09:00", now)).toBeNull();
  expect(validateListingStart("2027-01-07T14:59:59Z", now)).toBeNull();
  for (const date of [
    "2027-01-01T00:05:00+09:00", "2027-01-01T00:04:00+09:00", "2027-01-08T00:00:00+09:00",
    "2027-01-07T15:00:00Z", "2027-01-03T00:00", "2027-01-01T24:00:00+09:00", "invalid",
  ]) {
    expect(validateListingStart(date, now)).toBeTruthy();
  }
  expect(validateListingStart("2027-02-29T18:00:00+09:00", Date.parse("2027-02-27T00:00:00Z")))
    .toBeTruthy();
});

test("Suwon solo listings accept both sports and reject inconsistent inputs", () => {
  expect(validateListing(listing, now)).toBeNull();
  expect(validateListing({
    ...listing, sport_type: "soccer", futsal_format: null, position_targets: ["attack", "midfielder"],
    total_slots: 9, remaining_slots: 9, contact_type: "phone", contact_link: "010-1234-5678",
  }, now)).toBeNull();
  const invalid: Partial<CreateMatchInput>[] = [
    { title: " " }, { address: "경기 용인시 수원길" }, { lat: NaN }, { lng: 129.5 },
    { fee: -1 }, { fee: 1.1 }, { fee: Infinity }, { duration_minutes: 0 }, { duration_minutes: 360 },
    { mode: "team" }, { listing_type: "partial_join" }, { max_group_size: 2 },
    { total_slots: 2 }, { remaining_slots: 0 }, { total_slots: 10, remaining_slots: 10 },
    { sport_type: "soccer" }, { position_targets: ["attack"] }, { note: "가".repeat(MAX_NOTE_LENGTH + 1) },
  ];
  for (const delta of invalid) {
    expect(validateListing({ ...listing, ...delta }, now), JSON.stringify(delta)).toBeTruthy();
  }
});

test("one-person participation and database action inputs are checked before use", () => {
  const matchId = "661ead76-ab20-4291-9d0a-e60cd98b66ce";
  expect(validateParticipation({ matchId, requestedCount: 1, message: "" })).toBeNull();
  for (const requestedCount of [0, -1, 0.5, 1.5, 2, NaN]) {
    expect(validateParticipation({ matchId, requestedCount, message: "" })).toBeTruthy();
  }
  expect(() => assertRequestAction(matchId, "환영합니다")).not.toThrow();
  expect(() => assertRequestAction(matchId, "a".repeat(MAX_NOTE_LENGTH + 1))).toThrow();
  expect(() => assertRequestAction("not-a-uuid")).toThrow();
});

test("single-step host confirmation grants contact and deducts a slot atomically", () => {
  const seed = createDemoSeed();
  const draft = { ...listing, start_at: new Date(Date.now() + 3_600_000).toISOString() };
  expect(validateListing(draft)).toBeNull();
  const created = createMatch(seed, draft);
  const applicant = switchProfile(created.state, "profile-junseo");
  const input = { matchId: created.match.id, requestedCount: 1, message: "" };
  expect(validateParticipation(input)).toBeNull();
  const pending = submitParticipation(applicant, input);
  expect(getParticipationContactActions(pending.state, pending.request)).toEqual([]);
  expect(() => submitParticipation(pending.state, input)).toThrow();
  const host = switchProfile(pending.state, seed.currentProfileId);
  expect(() => acceptParticipation(host, pending.request.id)).toThrow();
  const confirmed = confirmParticipation(host, pending.request.id);
  expect(getParticipationContactActions(confirmed.state, confirmed.request)).toEqual([]);
  const viewer = switchProfile(confirmed.state, applicant.currentProfileId);
  expect(getParticipationContactActions(viewer, confirmed.request)).toMatchObject([
    { kind: "openchat", href: listing.contact_link },
  ]);
  const afterMatch = Date.parse(draft.start_at) + draft.duration_minutes * 60_000;
  expect(canViewSharedContact(viewer.currentProfileId, confirmed.request, created.match, afterMatch)).toBe(false);
  expect(host.matches[0].remaining_slots).toBe(1);
  expect(() => confirmParticipation(confirmed.state, confirmed.request.id)).toThrow();
  expect(confirmed.state.matches[0]).toMatchObject({ remaining_slots: 0, status: "matched" });
});

test("filling two spots expires surplus applications and undo restores one spot", () => {
  const seed = createDemoSeed();
  const draft = {
    ...listing, total_slots: 2, remaining_slots: 2,
    start_at: new Date(Date.now() + 3_600_000).toISOString(),
  };
  const created = createMatch(seed, draft);
  let state = created.state;
  const ids: string[] = [];
  for (const player of seed.profiles.filter((profile) => profile.id !== seed.currentProfileId)) {
    const pending = submitParticipation(switchProfile(state, player.id), {
      matchId: created.match.id, requestedCount: 1, message: "",
    });
    state = switchProfile(pending.state, seed.currentProfileId);
    ids.push(pending.request.id);
  }

  expect(state.matches[0].remaining_slots).toBe(2);
  expect(cancelMatch(state, created.match.id).match.status).toBe("cancelled");
  state = confirmParticipation(state, ids[0]).state;
  expect(state.matches[0]).toMatchObject({ status: "open", remaining_slots: 1 });
  state = confirmParticipation(state, ids[1]).state;
  expect(state.matches[0]).toMatchObject({ status: "matched", remaining_slots: 0 });
  const extra = state.participationRequests.find((request) => request.id === ids[2])!;
  expect(extra.status).toBe("expired");
  expect(getParticipationContactActions(switchProfile(state, extra.requester_profile_id), extra)).toEqual([]);
  expect(() => cancelParticipationConfirmation(state, ids[1])).toThrow();
  const requesterId = state.participationRequests.find((row) => row.id === ids[1])!.requester_profile_id;
  const requested = requestCancellation(switchProfile(state, requesterId), ids[1]);
  const undo = cancelParticipationConfirmation(switchProfile(requested.state, seed.currentProfileId), ids[1]);
  expect(undo.request.status).toBe("withdrawn");
  expect(undo.state.matches[0]).toMatchObject({ status: "open", remaining_slots: 1 });
  state = undo.state;
  const closed = cancelMatch(state, created.match.id);
  expect(closed.match.status).toBe("matched");
  expect(closed.state.participationRequests.find((request) => request.id === ids[0])?.status).toBe("confirmed");
});

test("withdrawal permits a fresh application, and host cancellation rejects pending requests", () => {
  const seed = createDemoSeed();
  const created = createMatch(seed, {
    ...listing, start_at: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const player = switchProfile(created.state, "profile-junseo");
  const input = { matchId: created.match.id, requestedCount: 1, message: "" };
  const pending = submitParticipation(player, input);
  const withdrawn = withdrawParticipation(pending.state, pending.request.id);
  expect(withdrawn.request.status).toBe("withdrawn");
  const retry = submitParticipation(withdrawn.state, input);
  const closed = cancelMatch(switchProfile(retry.state, seed.currentProfileId), created.match.id);
  expect(closed.match.status).toBe("cancelled");
  expect(closed.state.participationRequests.find((item) => item.id === retry.request.id)?.status).toBe("rejected");
});
