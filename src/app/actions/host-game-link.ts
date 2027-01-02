"use server";

import { getEnrollmentAction } from "@/app/actions/account";
import { getAppDataSource } from "@/lib/app-config";
import {
  type HostLinkAction, type HostLinkResult, linkFailure, linkMessages, readHostLink, validHostLimit,
} from "@/lib/host-game-link";
import { assertDatabaseId } from "@/lib/listing-validation";
import { socialOrigin, socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { publicPolicy } from "@/lib/support-email";

export type { HostLinkAction, HostLinkResult } from "@/lib/host-game-link";

export async function hostGameLink(
  matchId: string, action: HostLinkAction, limit = 5, revision: string | null = null,
): Promise<HostLinkResult> {
  if (getAppDataSource() !== "supabase" || !["status", "create", "rotate", "revoke"].includes(action) ||
      !validHostLimit(limit)) return linkFailure(linkMessages.invalid);
  try {
    assertDatabaseId(matchId);
    if (action === "rotate") assertDatabaseId(revision ?? "");
    else if (revision !== null) return linkFailure(linkMessages.invalid);
  } catch { return linkFailure(linkMessages.invalid); }
  const origin = socialOrigin();
  if (action !== "revoke" && (!origin || !socialProviders().length || !publicPolicy(process.env))) {
    return linkFailure("간편 로그인과 공개 안내 설정을 마친 뒤 초대할 수 있어요.", true);
  }
  try {
    const account = await getEnrollmentAction();
    if (!account.ownerId || account.suspended || (!account.enrolled && !(action === "revoke" && account.operator))) {
      return linkFailure(linkMessages.forbidden);
    }
    // The RPC rechecks ownership, independent venue review and availability under lock.
    const client = await createServerSupabaseClient();
    const { data, error } = await client.rpc("match_invite_link", {
      p_action: action, p_match: matchId, p_limit: limit, p_revision: revision,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) return linkFailure(error.message === "RATE_LIMIT_HOUR" ? linkMessages.hourly : linkMessages.uncertain);
    return readHostLink(data, action, matchId, limit, origin, Date.now(), revision);
  } catch { return linkFailure(); }
}
