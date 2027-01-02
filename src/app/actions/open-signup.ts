"use server";

import { getEnrollmentAction, getInviteWindowAction } from "@/app/actions/account";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { type JoinFields, profileProblem } from "@/lib/group-entry";
import { type SignupResult, type SignupWindow, signupFailures, signupReturn } from "@/lib/open-signup";
import { socialProviders } from "@/lib/social-config";
import { createPublicServerSupabaseClient, createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

// socialProviders also requires the live data source and the published policy.
export async function getSignupWindowAction(): Promise<SignupWindow> {
  if (!socialProviders().includes("kakao")) return "closed";
  try {
    const { data, error } = await createPublicServerSupabaseClient()
      .rpc("open_signup_status").abortSignal(AbortSignal.timeout(4000));
    if (!error && (data === "open" || data === "closed" || data === "full" || data === "reserved")) return data;
  } catch { /* unavailable is never permission to join */ }
  return "unavailable";
}

function kakaoIdentity(user: Awaited<ReturnType<typeof getServerAuthUser>>) {
  return !!user && !user.is_anonymous && !!user.email && !!user.email_confirmed_at &&
    !!user.identities?.some(identity => identity.provider === "kakao");
}

export type ActionAccess = {
  status: Awaited<ReturnType<typeof getEnrollmentAction>>;
  signup: SignupWindow;
  codes: boolean | null;
  identity: "guest" | "kakao" | "anonymous" | "other";
};

// Resolve the next step in one request, after a deliberate application or listing action.
// Returning members never need a new place, even if new admissions are paused.
export async function getActionAccess(path: string): Promise<ActionAccess> {
  const status = await getEnrollmentAction();
  if (!signupReturn(path) || status.enrolled || status.suspended || status.renew || status.recovery || status.operator) {
    return { status, signup: "closed", codes: false, identity: "guest" };
  }
  const [signup, codes, user] = await Promise.all([
    getSignupWindowAction(), getInviteWindowAction().catch(() => null),
    status.ownerId ? getServerAuthUser() : null,
  ]);
  return { status, signup, codes, identity: !user ? "guest" : user.is_anonymous ? "anonymous" :
    kakaoIdentity(user) ? "kakao" : "other" };
}

export async function registerMember(path: string, owner: string, fields: JoinFields): Promise<SignupResult> {
  if (!signupReturn(path) || !socialProviders().includes("kakao")) return "closed";
  if (!owner || !fields || fields.adult !== true || fields.consent !== true || fields.sharing !== true ||
      fields.version !== CONSENT_VERSION || typeof fields.nickname !== "string" || profileProblem(fields)) return "consent";
  try {
    const user = await getServerAuthUser();
    if (!user || user.id !== owner) return "session";
    if (!kakaoIdentity(user)) return "identity";
    const { data, error } = await (await createServerSupabaseClient()).rpc("open_signup", {
      p_adult: true, p_consent: true, p_sharing: true, p_consent_version: CONSENT_VERSION,
      p_nickname: fields.nickname.trim(), p_age: fields.age, p_skill: fields.skill,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) return error.message === "RATE_LIMIT_HOUR" ? "limited" : "unavailable";
    const status = data?.status;
    return typeof status === "string" && (status === "joined" || status === "member" || Object.hasOwn(signupFailures, status))
      ? status as SignupResult : "unavailable";
  } catch { return "unavailable"; }
}
