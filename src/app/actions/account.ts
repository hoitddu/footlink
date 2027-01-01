"use server";

import { ensureAnonymousSessionAction } from "@/app/actions/auth";
import { publicPolicy } from "@/lib/support-email";
import { getAppDataSource } from "@/lib/app-config";
import {
  CONSENT_VERSION, type BetaStatus, caseParams, enrollmentParams, parseBetaStatus, prepareEnrollment, redeemEnrollment,
  type AccountCaseKind, type EnrollmentInput,
} from "@/lib/current-profile-beta";
import { createPublicServerSupabaseClient, createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

export async function getEnrollmentAction(): Promise<BetaStatus & { ownerId: string | null }> {
  if (getAppDataSource() !== "supabase") throw new Error("LIVE_ONLY");
  const user = await getServerAuthUser();
  if (!user) return { ownerId: null, enrolled: false, suspended: false, operator: false };
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("beta_status").abortSignal(AbortSignal.timeout(6000));
  if (error) throw new Error("BETA_STATUS_UNAVAILABLE");
  return { ownerId: user.id, ...parseBetaStatus(data) };
}

// Availability only. Never return seat counts, invite codes or member records.
export async function getInviteWindowAction(): Promise<boolean> {
  if (getAppDataSource() !== "supabase" || !publicPolicy(process.env)) return false;
  const { data, error } = await createPublicServerSupabaseClient()
    .rpc("beta_invites_open").abortSignal(AbortSignal.timeout(4000));
  if (error || typeof data !== "boolean") throw new Error("INVITE_STATE_UNAVAILABLE");
  return data;
}

export async function prepareEnrollmentAction(expectedOwner: string | null, input: EnrollmentInput) {
  if (getAppDataSource() !== "supabase" || !enrollmentParams(input)) return null;
  const user = await getServerAuthUser();
  if (!await getInviteWindowAction()) return null;
  return prepareEnrollment(expectedOwner, user?.id ?? null, ensureAnonymousSessionAction);
}

export async function enrollAction(expectedOwner: string, input: EnrollmentInput) {
  if (getAppDataSource() !== "supabase") throw new Error("LIVE_ONLY");
  if (!publicPolicy(process.env)) return "invalid";
  // This is a separate action request. Only an already persisted session can redeem.
  const user = await getServerAuthUser();
  return redeemEnrollment(expectedOwner, user?.id ?? null, input, async (params) => {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("beta_enroll", params);
    if (error?.message === "RATE_LIMIT_HOUR") return "limited";
    if (error) throw new Error("ENROLLMENT_UNAVAILABLE");
    return data === true;
  });
}

export async function renewConsentAction(expectedOwner: string, input: Omit<EnrollmentInput, "code">) {
  if (getAppDataSource() !== "supabase" || !publicPolicy(process.env) ||
      input?.adult !== true || input.consent !== true || input.sharing !== true ||
      input.version !== CONSENT_VERSION || !expectedOwner) return false;
  const user = await getServerAuthUser();
  if (user?.id !== expectedOwner) return false;
  const { data, error } = await (await createServerSupabaseClient()).rpc("beta_renew", {
    p_adult: true, p_consent: true, p_sharing: true, p_version: CONSENT_VERSION,
  });
  if (error) throw new Error("RENEWAL_UNAVAILABLE");
  return data === true;
}

export async function requestAccountCaseAction(
  ownerId: string, kind: AccountCaseKind, note: string, confirmed: boolean,
) {
  const params = caseParams(kind, note, confirmed);
  if (getAppDataSource() !== "supabase" || !params) return null;
  const user = await getServerAuthUser();
  if (!user || user.id !== ownerId) return null;
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("beta_case", params);
  if (error || typeof data !== "string" || !data) return null;
  return data;
}
