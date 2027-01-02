import { accountReturn } from "@/lib/account-return";
import { inviteFailures } from "@/lib/group-entry";
import { assertDatabaseId } from "@/lib/listing-validation";

export const signupFailures = {
  closed: "지금은 신규 가입을 받지 않아요. 기존 회원은 계속 이용할 수 있어요.",
  reserved: "남은 가입 자리는 초대용으로 예약돼 있어요. 받은 초대 링크가 있다면 그 링크로 가입해 주세요.",
  full: "회원 정원 100명이 찼어요. 기존 회원은 계속 이용할 수 있어요.",
  forbidden: "현재 계정으로는 새로 가입할 수 없어요. 내 계정에서 상태를 확인해 주세요.",
  identity: inviteFailures.identity,
  consent: inviteFailures.consent,
  session: inviteFailures.session,
  limited: inviteFailures.limited,
  unavailable: inviteFailures.unavailable,
} as const;

export type SignupWindow = "open" | "closed" | "reserved" | "full" | "unavailable";
export type SignupResult = "joined" | "member" | keyof typeof signupFailures;

// Only a recruitment form or a canonical match can start first-use onboarding.
export function signupReturn(value: unknown): string | null {
  const path = accountReturn(value);
  if (path === "/create") return path;
  if (!path.startsWith("/match/")) return null;
  try { assertDatabaseId(path.slice(7)); } catch { return null; }
  return path;
}

export function signupPath(value: unknown) {
  const path = signupReturn(value);
  return path ? "/signup?returnTo=" + encodeURIComponent(path) : "/home";
}

export function isSignupPath(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("/signup?")) return false;
  return value === signupPath(new URLSearchParams(value.slice(8)).get("returnTo"));
}
