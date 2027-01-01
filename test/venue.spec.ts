import { expect, test } from "@playwright/test";
import { attendanceSummary, parseRecords, validRecord } from "@/components/attendance/records";
import { validateVenueTerms, validateProfile, validateParticipation } from "@/lib/listing-validation";

const terms = {
  venue_confirmed: true,
  setting: "indoor",
  fee: 12000,
  settlement: "onsite",
  venue_rules: "대관료 포함 · 풋살화 착용",
  cancel_policy: "우천 취소 시 전액 환불",
} as const;

test("new listings require a reservation, setting, rules, fee and cancellation terms", () => {
  expect(validateVenueTerms(terms)).toBeNull();
  expect(validateVenueTerms({ ...terms, fee: 0 })).toBeNull();
  expect(validateVenueTerms({ ...terms, setting: "outdoor" })).toBeNull();
  expect(validateVenueTerms({ ...terms, setting: "outdoor", settlement: "advance" })).toContain("현장 정산");
  for (const patch of [
    { fee: -1 }, { fee: 0.5 }, { venue_confirmed: false }, { setting: undefined }, { settlement: undefined }, { venue_rules: "  " },
    { venue_rules: "가".repeat(201) }, { cancel_policy: "  " }, { cancel_policy: "가".repeat(201) },
    { fee: 0, settlement: "advance" as const }, { venue_rules: "010-1234-5678" },
    { cancel_policy: "https://open.kakao.com/o/test" },
  ]) expect(validateVenueTerms({ ...terms, ...patch })).toBeTruthy();
});

test("profile gate rejects underage members and public contact disclosures", () => {
  const profile = { age: 19, preferred_regions: ["수원"], nickname: "수원회원", skill_level: "mid" as const };
  expect(validateProfile(profile)).toBeNull();
  expect(validateParticipation({ matchId: "m", requestedCount: 1, message: "010 1234 5678" })).toBeTruthy();
  expect(validateProfile({ ...profile, age: 18 })).toBeTruthy();
  expect(validateProfile({ ...profile, nickname: "수원팀 test@example.com" })).toBeTruthy();
});

const row = {
  match_id: "00000000-0000-0000-0000-000000000001",
  request_id: "00000000-0000-0000-0000-000000000002",
  title: "수원 풋살장", version: 1, confirmed: true, nickname: "수원킥", start_at: "2026-12-31T19:00:00+09:00", outcome: null, refunded: null,
};
const now = Date.parse("2027-01-01T00:00:00+09:00");

test("attendance admits only past requests and drops unexpected private RPC fields", () => {
  expect(parseRecords([{ ...row, contact_link: "private" }], now)).toEqual([row]);
  for (const payload of [null, [{ ...row, version: 0 }], [{ ...row, disputed: "false" }], [row, row], [{ ...row, request_id: "bad" }], [{ ...row, outcome: "accepted" }],
    [{ ...row, start_at: new Date(now + 1000).toISOString() }], [{ ...row, refunded: true }], [{ ...row, confirmed: false, outcome: "attended" }]]) {
    expect(() => parseRecords(payload, now)).toThrow();
  }
  expect(validRecord("no_show", false)).toBe(true);
  expect(validRecord("cancelled", true)).toBe(true);
  expect(validRecord("attended", null)).toBe(true);
  expect(validRecord("attended", false)).toBe(false);
  expect(validRecord("cancelled", "false")).toBe(false);
  expect(validRecord("confirmed", null)).toBe(false);
});

test("attendance denominator excludes unverified people and cancellations", () => {
  expect(attendanceSummary([{ outcome: "no_show", disputed: true }]).known).toBe(0);
  expect(attendanceSummary([{ outcome: null }, { outcome: "cancelled" }]).known).toBe(0);
  expect(attendanceSummary([
    { outcome: "attended" }, { outcome: null }, { outcome: "no_show" }, { outcome: "cancelled" },
  ])).toEqual({ attended: 1, known: 2, cancelled: 1, pending: 1 });
});

test("a disputed no-show remains visible for resolution but never counts in attendance", () => {
  const request = { ...row, outcome: "no_show", cancellation_requested_at: "2026-12-31T18:30:00+09:00",
    prepaid: true, refund_status: "unknown" };
  const records = parseRecords([request], now);
  expect(records[0]).toEqual(request);
  expect(attendanceSummary(records)).toEqual({ attended: 0, known: 0, cancelled: 0, pending: 0 });
  for (const patch of [{ cancellation_requested_at: row.start_at }, { cancellation_requested_at: "invalid" },
    { refund_status: "unsupported" }, { prepaid: "yes" }]) {
    expect(() => parseRecords([{ ...request, ...patch }], now)).toThrow();
  }
});
