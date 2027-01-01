import { expect, test } from "@playwright/test";
import { isResolution, refundResolution } from "../src/lib/refund";
import { accountReturn } from "../src/lib/account-return";
import { incompletePolicy, publicMailbox, publicPolicy, supportEmail } from "../src/lib/support-email";

test("unknown is distinct from a host explicitly selecting not required", () => {
  expect(refundResolution(null)).toBe("not_required");
  expect(refundResolution(false)).toBe("pending");
  expect(refundResolution(true)).toBe("refunded");
  for (const value of ["unknown", "", false, null, "true"]) expect(isResolution(value)).toBe(false);
  for (const value of ["pending", "refunded", "not_required"]) expect(isResolution(value)).toBe(true);
});

test("external help uses only an explicitly configured public mailbox", () => {
  expect(supportEmail(" help+beta@example.invalid ")).toBe("help+beta@example.invalid");
  for (const value of [undefined, "", "not-an-email", "help@example.invalid?body=test",
    "support@example.invalid\nbcc:x@example.invalid", "help@example.invalid%0a"]) {
    expect(supportEmail(value)).toBeNull();
  }
});

test("account return path permits internal screens only and strips no secrets into navigation", () => {
  for (const allowed of ["/home", "/profile", "/create", "/match/7f1f1a11-9bbc-410b-a66e-1e7dd6222001"]) {
    expect(accountReturn(allowed)).toBe(allowed);
  }
  for (const path of [undefined, ["/create"], "/match/../home", "/match/x?invite=private", "/create#private",
    "javascript:void(0)", "/account", "//outside.example.invalid", "/match/%2Foutside", "/ops"]) {
    expect(accountReturn(path)).toBe("/account");
  }
});

test("new invitations need all approved disclosures and one public support mailbox", () => {
  const settings = {
    FOOTLINK_SUPPORT_EMAIL: "ops@example.invalid", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:15422", FOOTLINK_PRIVACY_OWNER: "가상 담당",
    FOOTLINK_PRIVACY_PROCESSORS: "가상 수탁자와 업무 내역",
    FOOTLINK_PRIVACY_TRANSFER: "가상 이전 대상과 지역",
    FOOTLINK_PRIVACY_RETENTION: "가상 데이터별 보관 기준",
  };
  expect(publicPolicy(settings)?.email).toBe(settings.FOOTLINK_SUPPORT_EMAIL);
  for (const key of Object.keys(settings)) {
    expect(publicPolicy({ ...settings, [key]: " " })).toBeNull();
  }
  expect(publicPolicy({ ...settings, FOOTLINK_SUPPORT_EMAIL: "bad address" })).toBeNull();
  expect(incompletePolicy({ ...settings, NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid" })).toEqual(["FOOTLINK_SUPPORT_EMAIL"]);
  for (const text of ["운영사 미정", "추후 입력합니다", "TBD", "담당자 작성 예정"]) {
    expect(incompletePolicy({ ...settings, FOOTLINK_PRIVACY_OWNER: text })).toEqual(["FOOTLINK_PRIVACY_OWNER"]);
  }
});

test("reserved mailboxes and malformed public help links stay hidden", () => {
  for (const email of ["ops@-bad.kr", "ops.@foo.kr", "a@a-.kr", "a@example.com", "a@b.example.net", "a@a.test", "a@b.INVALID"]) {
    expect(publicMailbox({ FOOTLINK_SUPPORT_EMAIL: email })).toBeNull();
  }
  expect(publicMailbox({ FOOTLINK_SUPPORT_EMAIL: "ops@example.invalid", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1555.evil" })).toBeNull();
});

test("a dedicated support address is available independently of enrollment approval", () => {
  const source = { FOOTLINK_SUPPORT_EMAIL: "help@sample-club.kr" };
  expect(publicMailbox(source)).toBe(source.FOOTLINK_SUPPORT_EMAIL);
  expect(publicPolicy(source)).toBeNull();
  expect(incompletePolicy(source)).toEqual([
    "FOOTLINK_PRIVACY_OWNER", "FOOTLINK_PRIVACY_RETENTION",
    "FOOTLINK_PRIVACY_PROCESSORS", "FOOTLINK_PRIVACY_TRANSFER",
  ]);
});
