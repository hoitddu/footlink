"use server";

import { getEnrollmentAction } from "@/app/actions/account";
import { getAppDataSource } from "@/lib/app-config";
import {
  type HostLinkAction, type HostLinkResult, linkFailure, linkMessages, readHostLink, validHostLimit,
} from "@/lib/host-game-link";
import { assertDatabaseId } from "@/lib/listing-validation";
import { socialOrigin, socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { formatTimeRange } from "@/lib/utils";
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
    // The RPC checks ownership before the review step and again at issuance.
    const client = await createServerSupabaseClient();
    const { data, error } = await client.rpc("match_invite_link", {
      p_action: action, p_match: matchId, p_limit: limit, p_revision: revision,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) return linkFailure(error.message === "RATE_LIMIT_HOUR" ? linkMessages.hourly : linkMessages.uncertain);
    if (account.operator && data?.matchId === matchId.toLowerCase() && data.status === "closed" && action !== "revoke") {
      return { status: "operatorClosed" };
    }
    if (action === "status" && data?.matchId === matchId.toLowerCase() &&
        data.status === "unverified" && account.operator) {
      const allowed = await client.rpc("solo_venue_review_available").abortSignal(AbortSignal.timeout(5000));
      if (allowed.error || typeof allowed.data !== "boolean") return linkFailure();
      if (!allowed.data) return linkFailure(linkMessages.independent);
      // Show only the public booking details for this review. review_venue rechecks
      // the current operator, match, session and exact version on submission.
      const { data: game, error: lookupError } = await client.from("matches")
        .select("terms_version,title,address,start_at,duration_minutes,venue_verified")
        .eq("id", matchId).eq("on_hold", false).eq("status", "open")
        .abortSignal(AbortSignal.timeout(5000)).maybeSingle();
      if (lookupError || !game || game.venue_verified !== false ||
          !Number.isSafeInteger(game.terms_version) || game.terms_version < 1 ||
          !game.title || !game.address || !Number.isFinite(Date.parse(game.start_at)) ||
          !Number.isSafeInteger(game.duration_minutes) || game.duration_minutes <= 0) return linkFailure();
      const day = new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", weekday: "short",
      }).format(Date.parse(game.start_at));
      return {
        status: "review", version: game.terms_version, title: game.title, address: game.address,
        schedule: day + " " + formatTimeRange(game.start_at, game.duration_minutes),
      };
    }
    return readHostLink(data, action, matchId, limit, origin, Date.now(), revision);
  } catch { return linkFailure(); }
}
