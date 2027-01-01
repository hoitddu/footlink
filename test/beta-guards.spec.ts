import { expect, test } from "@playwright/test";
import { isResolution, refundResolution } from "../src/lib/refund";
import { accountReturn } from "../src/lib/account-return";
import { publicPolicy, supportEmail } from "../src/lib/support-email";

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
    FOOTLINK_SUPPORT_EMAIL: "team@example.invalid", FOOTLINK_PRIVACY_OWNER: "가상 담당",
    FOOTLINK_PRIVACY_PROCESSORS: "가상 수탁자와 업무 내역",
    FOOTLINK_PRIVACY_TRANSFER: "가상 이전 대상과 지역",
    FOOTLINK_PRIVACY_RETENTION: "가상 데이터별 보관 기준",
  };
  expect(publicPolicy(settings)?.email).toBe(settings.FOOTLINK_SUPPORT_EMAIL);
  for (const key of Object.keys(settings)) {
    expect(publicPolicy({ ...settings, [key]: " " })).toBeNull();
  }
  expect(publicPolicy({ ...settings, FOOTLINK_SUPPORT_EMAIL: "bad address" })).toBeNull();
});
