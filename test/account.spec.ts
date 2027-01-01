import { expect, test } from "@playwright/test";
import { changeEmailSession, EmailBackoffError, resendSeconds } from "@/components/profile/account-auth";
import {
  caseParams, CONSENT_VERSION, enrollmentParams, parseBetaStatus, prepareEnrollment,
  redeemEnrollment, type AccountCaseKind,
} from "@/lib/current-profile-beta";
import { AGE_BANDS } from "@/lib/constants";

test("invitation requires adult status, current consent and a 16-character code", () => {
  const input = { code: "abc123def456gh78", adult: true, consent: true, sharing: true, version: CONSENT_VERSION };
  expect(enrollmentParams(input)).toEqual({
    p_code: "ABC123DEF456GH78", p_adult: true, p_consent: true, p_sharing: true, p_consent_version: "2027-01-01.v2",
  });
  for (const change of [{ adult: false }, { consent: false }, { sharing: false }, { code: "!" }, { version: "old" }, { code: "" }]) {
    expect(enrollmentParams({ ...input, ...change })).toBeNull();
  }
  expect(Math.min(...AGE_BANDS.map((age) => age.value))).toBe(19);
});

test("blocked cookies and switched accounts cannot consume a one-use invitation", async () => {
  const input = { code: "abc123def456gh78", adult: true, consent: true, sharing: true, version: CONSENT_VERSION };
  let spent = 0;
  const redeem = async () => { spent++; return true; };
  const id = await prepareEnrollment(null, null, async () => "new-guest");
  expect(id).toBe("new-guest");
  expect(await redeemEnrollment(id!, null, input, redeem)).toBe("session");
  expect(await redeemEnrollment(id!, "someone-else", input, redeem)).toBe("session");
  expect(await redeemEnrollment(id!, id, { ...input, adult: false }, redeem)).toBe("invalid");
  expect(await redeemEnrollment(id!, id, { ...input, consent: false }, redeem)).toBe("invalid");
  expect(spent).toBe(0);
  expect(await redeemEnrollment(id!, id, input, redeem)).toBe("enrolled");
  expect(spent).toBe(1);
});

test("session preparation never replaces an existing, changed or expired identity", async () => {
  const create = async () => { throw new Error("must not create another account"); };
  expect(await prepareEnrollment("existing", "existing", create)).toBe("existing");
  expect(await prepareEnrollment(null, "existing", create)).toBeNull();
  expect(await prepareEnrollment("previous", "existing", create)).toBeNull();
  expect(await prepareEnrollment("previous", null, create)).toBeNull();
});

test("missing or suspended status cannot grant enrollment or operator tools", () => {
  expect(() => parseBetaStatus({ enrolled: true })).toThrow();
  expect(() => parseBetaStatus(null)).toThrow();
  expect(parseBetaStatus({ enrolled: true, suspended: true, operator: true })).toEqual({
    enrolled: false, operator: false, suspended: true,
  });
});

test("account requests cannot target another account and deletion requires confirmation", () => {
  for (const kind of ["access", "correction", "appeal", "deletion"] as const) {
    expect(caseParams(kind, " 요청 ", true)).toEqual({
      p_kind: kind, p_match_id: null, p_target_id: null, p_note: "요청",
    });
  }
  expect(caseParams("deletion", "삭제", false)).toBeNull();
  for (const note of [" ", " 가 ", "x".repeat(501), "010-1234-5678", "０１０１２３４５６７８", "user@example.invalid", "https://example.invalid"]) {
    expect(caseParams("access", note, false)).toBeNull();
  }
  expect(caseParams("access", "x".repeat(500), false)?.p_note).toHaveLength(500);
  expect(caseParams("__proto__" as AccountCaseKind, "삭제", true)).toBeNull();
});

// A fake auth client exercises the OTP protocol without sending mail or touching a project.
const email = "player@example.invalid";
const guest = { id: "player-1", is_anonymous: true, new_email: email };
const linked = { ...guest, is_anonymous: false, email, email_confirmed_at: "2027-01-01" };

function fakeAuth(anonymous: boolean, verifiedId = linked.id) {
  let user: typeof guest | typeof linked | null = anonymous ? guest : null;
  const calls: unknown[] = [];
  const auth = {
    updateUser: async (input: unknown) => { calls.push(["link", input]); return { error: null }; },
    signInWithOtp: async (input: unknown) => { calls.push(["login", input]); return { error: null }; },
    verifyOtp: async (input: unknown) => {
      calls.push(["confirm", input]);
      user = { ...linked, id: verifiedId };
      return { data: { user }, error: null };
    },
  } as unknown as Parameters<typeof changeEmailSession>[3];
  return { auth, readUser: async () => user, calls };
}

test("linking upgrades the existing user while recovery never creates an account", async () => {
  for (const owner of [guest.id, null]) {
    const { auth, readUser, calls } = fakeAuth(Boolean(owner));
    await changeEmailSession(owner, email, undefined, auth, readUser);
    await changeEmailSession(owner, email, "12345678", auth, readUser);
    expect(calls).toEqual([
      owner ? ["link", { email }] : ["login", { email, options: { shouldCreateUser: false } }],
      ["confirm", { email, token: "12345678", type: owner ? "email_change" : "email" }],
    ]);
    expect((await readUser())?.id).toBe(guest.id);
  }
});

test("stale session and unexpected account changes cannot count as a successful upgrade", async () => {
  const { auth, readUser, calls } = fakeAuth(true, "another-user");
  await expect(changeEmailSession(null, email, undefined, auth, readUser)).rejects.toThrow("로그인 상태");
  await expect(changeEmailSession(guest.id, email, "abcd", auth, readUser)).rejects.toThrow("인증번호");
  expect(calls).toHaveLength(0);
  await expect(changeEmailSession(guest.id, email, "123456", auth, readUser)).rejects.toThrow("연결을 확인");
});

test("renewal and recovery keep activity disabled until both are complete", () => {
  const member = { enrolled: true, suspended: false, operator: false };
  expect(parseBetaStatus({ ...member, renew: true }).enrolled).toBe(false);
  expect(parseBetaStatus({ ...member, recovery: true }).enrolled).toBe(false);
  expect(parseBetaStatus(member).enrolled).toBe(true);
});

test("resend countdown expires on elapsed wall time and ignores invalid deadlines", () => {
  expect(resendSeconds(60_000, 0)).toBe(60);
  expect(resendSeconds(60_000, 59_999)).toBe(1);
  for (const value of [0, -1, NaN, Infinity, 60_001]) expect(resendSeconds(value, 0)).toBe(0);
});

test("a guest cannot submit another session's OTP or an OTP with no pending email", async () => {
  const { auth, calls } = fakeAuth(true);
  for (const new_email of [undefined, "other@example.invalid"]) {
    await expect(changeEmailSession(guest.id, email, "234567", auth, async () => ({ ...guest, new_email })))
      .rejects.toThrow("요청한 주소");
  }
  expect(calls).toEqual([]);
});

test("delivery errors give safe next steps without disclosing provider details or account existence", async () => {
  for (const [code, status, message] of [
    ["email_address_not_authorized", 403, "발송 설정"],
    ["otp_disabled", 400, "발송 설정"],
    ["email_provider_disabled", 400, "발송 설정"],
    ["over_email_send_rate_limit", 429, "한도"],
    ["over_request_rate_limit", 429, "한도"],
    ["unexpected_failure", 500, "발송 여부"],
    ["user_not_found", 400, "이전에 연결한 주소"],
    ["otp_expired", 403, "만료"],
  ] as const) {
    const fail = async () => ({ error: { code, status, message: "비밀 " + email } });
    const auth = { signInWithOtp: fail, verifyOtp: fail } as unknown as Parameters<typeof changeEmailSession>[3];
    const result = changeEmailSession(null, email, code === "otp_expired" ? "123456" : undefined, auth, async () => null);
    await expect(result).rejects.toThrow(message);
    await expect(result).rejects.not.toThrow("비밀");
    if (status === 429 || status >= 500) await expect(result).rejects.toBeInstanceOf(EmailBackoffError);
  }
});

test("uncertain sessions stop before sending or prompt refresh after successful verification", async () => {
  const { auth, calls } = fakeAuth(true);
  const unavailable = async () => { throw new Error("network"); };
  await expect(changeEmailSession(guest.id, email, undefined, auth, unavailable)).rejects.toThrow("로그인 상태");
  expect(calls).toHaveLength(0);
  let checks = 0;
  await expect(changeEmailSession(guest.id, email, "123456", auth, async () => checks++ ? unavailable() : guest))
    .rejects.toThrow("새로고침");
  expect(calls).toHaveLength(1);
});
