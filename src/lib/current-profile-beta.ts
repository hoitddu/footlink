import { containsContact } from "@/lib/public-text";

export const CONSENT_VERSION = "2027-01-01.v2";

export type BetaStatus = { enrolled: boolean; operator: boolean; suspended: boolean; renew?: boolean; recovery?: boolean };

export function parseBetaStatus(value: unknown): BetaStatus {
  if (!value || typeof value !== "object" ||
      !("enrolled" in value) || typeof value.enrolled !== "boolean" ||
      !("operator" in value) || typeof value.operator !== "boolean" ||
      !("suspended" in value) || typeof value.suspended !== "boolean") {
    throw new Error("INVALID_BETA_STATUS");
  }
  const renew = "renew" in value && value.renew === true;
  const recovery = "recovery" in value && value.recovery === true;
  return {
    ...(renew && !value.suspended ? { renew: true } : {}),
    ...(recovery && !value.suspended ? { recovery: true } : {}),
    enrolled: value.enrolled && !value.suspended && !renew && !recovery,
    operator: value.operator && !value.suspended,
    suspended: value.suspended,
  };
}

export type EnrollmentInput = {
  code: string;
  adult: boolean;
  consent: boolean;
  sharing: boolean;
  version: string;
};

export function enrollmentParams(input: EnrollmentInput) {
  if (!input || input.adult !== true || input.consent !== true || input.sharing !== true ||
      input.version !== CONSENT_VERSION || typeof input.code !== "string" ||
      !/^[A-Za-z0-9]{16}$/.test(input.code.trim())) return null;
  return { p_code: input.code.trim().toUpperCase(), p_adult: true, p_consent: true, p_sharing: true, p_consent_version: CONSENT_VERSION };
}

// New users must complete a cookie round trip before spending a one-use invite.
// An authenticated request can reuse its existing identity but may never replace it.
export async function prepareEnrollment(
  expectedOwner: string | null, currentOwner: string | null, create: () => Promise<string | null>,
) {
  if (expectedOwner !== currentOwner) return null;
  return currentOwner ?? create();
}

export async function redeemEnrollment(
  expectedOwner: string,
  currentOwner: string | null,
  input: EnrollmentInput,
  redeem: (params: NonNullable<ReturnType<typeof enrollmentParams>>) => Promise<boolean | "limited">,
): Promise<"session" | "invalid" | "enrolled" | "limited"> {
  if (!expectedOwner || currentOwner !== expectedOwner) return "session";
  const params = enrollmentParams(input);
  if (!params) return "invalid";
  const result = await redeem(params);
  if (result === "limited") return "limited";
  return result === true ? "enrolled" : "invalid";
}

export const ACCOUNT_CASES = {
  access: "개인정보 열람",
  correction: "개인정보 정정",
  appeal: "이용 제한 이의 신청",
  deletion: "동의 철회·탈퇴 및 삭제",
} as const;

export type AccountCaseKind = keyof typeof ACCOUNT_CASES;

export function caseParams(kind: AccountCaseKind, note: string, confirmed: boolean) {
  if (typeof kind !== "string" || !Object.hasOwn(ACCOUNT_CASES, kind) ||
      (kind === "deletion" && confirmed !== true) ||
      typeof note !== "string" || note.trim().length < 2 || note.trim().length > 500 ||
      note.includes("\0") || containsContact(note)) return null;
  return { p_kind: kind, p_match_id: null, p_target_id: null, p_note: note.trim() };
}
