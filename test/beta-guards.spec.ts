import { expect, test } from "@playwright/test";
import { isResolution, refundResolution } from "../src/lib/refund";
import { supportEmail } from "../src/lib/support-email";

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
