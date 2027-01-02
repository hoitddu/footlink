"use server";

import { getEnrollmentAction } from "@/app/actions/account";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { type InviteCheck, type InviteFailure, type JoinFields, inviteFailures, profileProblem, validGroupToken } from "@/lib/group-entry";
import { assertDatabaseId } from "@/lib/listing-validation";
import { signupReturn } from "@/lib/open-signup";
import { socialProviders } from "@/lib/social-config";
import { createPublicServerSupabaseClient, createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

function fail(reason: unknown): InviteCheck {
  return { state: "error", reason: typeof reason === "string" && Object.hasOwn(inviteFailures, reason)
    ? reason as InviteFailure : "unavailable" };
}
function destination(match: unknown) {
  if (match == null) return "/home";
  assertDatabaseId(match as string);
  return "/match/" + match;
}
function verified(user: Awaited<ReturnType<typeof getServerAuthUser>>) {
  return user && !user.is_anonymous && !!user.email_confirmed_at && !!user.email &&
    user.identities?.some(identity => identity.provider === "kakao");
}

export type InvitePreview = InviteCheck | { state: "browse"; href: string } | { state: "existing"; href: string };

// Read-only, even when an authenticated user opens the link. A preview cannot spend a seat.
export async function checkGroupInvite(token: string, matchId?: string, action?: string): Promise<InvitePreview> {
  if (!validGroupToken(token)) return fail("invalid");
  const enabled = socialProviders();
  if (!enabled.includes("kakao")) return fail("closed");
  try {
    const [user, { data, error }] = await Promise.all([getServerAuthUser(), createPublicServerSupabaseClient()
      .rpc("group_invite_info", { p_token: token }).abortSignal(AbortSignal.timeout(4500))]);
    if (error || !data) return fail("unavailable");
    if (matchId !== undefined) {
      assertDatabaseId(matchId);
      if (data.status !== "open" && data.status !== "full") return fail(data.status);
      if (data.matchId !== matchId) return fail("invalid");
    }
    if (action !== undefined && (!signupReturn(action) || data.matchId != null || matchId !== undefined)) return fail("invalid");
    if (user) {
      const status = await getEnrollmentAction();
      if (status.enrolled) return { state: "member", href: destination(data.matchId) };
      if (status.suspended || status.operator || status.renew || status.recovery) return fail("forbidden");
      if (!verified(user)) return fail("identity");
    }
    // An exhausted signup allowance can still point to a public, open match.
    // Return only the validated match path, never the invitation bearer.
    if (!user && data.status === "full" && data.matchId != null) {
      return { state: "existing", href: destination(data.matchId) };
    }
    if (data.status !== "open") return fail(data.status);
    if (!matchId && !action) return { state: "browse", href: destination(data.matchId) };
    return user ? { state: "signup", owner: user.id, game: action !== "/create" } : { state: "login" };
  } catch { return fail("unavailable"); }
}

export async function joinGroup(token: string, owner: string, fields: JoinFields, matchId?: string): Promise<InviteCheck> {
  const enabled = socialProviders();
  if (!enabled.includes("kakao")) return fail("closed");
  if (!validGroupToken(token) || !owner) return fail("invalid");
  if (!fields || fields.adult !== true || fields.consent !== true || fields.sharing !== true ||
      fields.version !== CONSENT_VERSION || profileProblem(fields)) return fail("consent");
  try {
    const user = await getServerAuthUser();
    if (user?.id !== owner) return fail("session");
    if (!verified(user)) return fail("identity");
    if (matchId !== undefined) {
      assertDatabaseId(matchId);
      // Never enroll against a token pasted onto another match. The RPC also
      // rechecks the immutable destination, eligibility and quota under lock.
      const preview = await createPublicServerSupabaseClient().rpc("group_invite_info", { p_token: token })
        .abortSignal(AbortSignal.timeout(4500));
      if (preview.error || !preview.data) return fail("unavailable");
      if (preview.data.status !== "open") return fail(preview.data.status);
      if (preview.data.matchId !== matchId) return fail("invalid");
    }
    const { data, error } = await (await createServerSupabaseClient()).rpc("group_signup", {
      p_token: token, p_adult: true, p_consent: true, p_sharing: true, p_consent_version: CONSENT_VERSION,
      p_nickname: fields.nickname.trim(), p_age: fields.age, p_skill: fields.skill,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) return fail(error.message === "RATE_LIMIT_HOUR" ? "limited" : "unavailable");
    if (data?.status !== "joined" && data?.status !== "member") return fail(data?.status);
    if (matchId !== undefined && data.matchId !== matchId) return fail("invalid");
    return { state: "member", href: destination(data.matchId) };
  } catch { return fail("unavailable"); }
}
