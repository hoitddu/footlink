"use server";

import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { type JoinFields, profileProblem } from "@/lib/group-entry";
import { type SignupResult, type SignupWindow, signupFailures } from "@/lib/open-signup";
import { socialProviders } from "@/lib/social-config";
import { createPublicServerSupabaseClient, createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

// socialProviders also requires the live data source and the published policy.
export async function getSignupWindowAction(): Promise<SignupWindow> {
  if (!socialProviders().length) return "closed";
  try {
    const { data, error } = await createPublicServerSupabaseClient()
      .rpc("open_signup_status").abortSignal(AbortSignal.timeout(4000));
    if (!error && (data === "open" || data === "closed" || data === "full" || data === "reserved")) return data;
  } catch { /* unavailable is never permission to join */ }
  return "unavailable";
}

export async function registerMember(owner: string, fields: JoinFields): Promise<SignupResult> {
  const enabled = socialProviders();
  if (!enabled.length) return "closed";
  if (!owner || !fields || fields.adult !== true || fields.consent !== true || fields.sharing !== true ||
      fields.version !== CONSENT_VERSION || typeof fields.nickname !== "string" || profileProblem(fields)) return "consent";
  try {
    const user = await getServerAuthUser();
    if (!user || user.id !== owner) return "session";
    if (user.is_anonymous || !user.email || !user.email_confirmed_at ||
        !user.identities?.some(identity => enabled.some(provider => provider === identity.provider))) return "identity";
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
