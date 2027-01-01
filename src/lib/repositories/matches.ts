import { withReleasedContacts } from "@/lib/supabase/released";
import { cache } from "react";

import { REGION_OPTIONS } from "@/lib/constants";
import { assertDatabaseId } from "@/lib/listing-validation";
import { getFeedMatches } from "@/lib/feed";
import { KST_DAY_MS, kstStartOfDay } from "@/lib/kst";
import { scheduleMatchLifecycleMaintenance } from "@/lib/repositories/lifecycle";
import { getCurrentProfile } from "@/lib/repositories/profiles";
import { createAppStateSnapshot } from "@/lib/repositories/snapshots";
import { createPublicServerSupabaseClient, createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";
import { mapMatchRequestRow, mapMatchRow, mapProfileRow } from "@/lib/supabase/mappers";
import {
  MATCH_DETAIL_SELECT,
  MATCH_FEED_SELECT,
  MATCH_REQUEST_PERSONALIZATION_SELECT,
  type ActivityMatchRequestRow,
  type DetailMatchRow,
  type DetailProfileRow,
  type FeedMatchRow,
} from "@/lib/supabase/selects";
import type { FeedContext, FeedDataSource } from "@/lib/types";

// Deduplicate within a render only. Cross-request stale responses can hide an outage or a held game.
const FEED_TIMEOUT_MS = 5_000;

const getCachedFeedRows = cache(
  async (regionSlug: string, todayKst: number) => {
    const supabase = createPublicServerSupabaseClient();
    const endExclusive = new Date(todayKst + 7 * KST_DAY_MS);

    // Keyset pagination keeps simultaneous kickoff times and changing rows
    // from shifting offset pages. The client ranks the complete seven-day pool.
    const pageSize = 120;
    const rows: FeedMatchRow[] = [];
    const cutoff = new Date().toISOString();
    const signal = AbortSignal.timeout(FEED_TIMEOUT_MS);
    let cursor: string | undefined;
    while (true) {
      const query = supabase
        .from("matches")
        .select(MATCH_FEED_SELECT)
        .eq("status", "open")
        .eq("listing_type", "mercenary")
        .eq("region_slug", regionSlug)
        .gt("remaining_slots", 0)
        .gt("start_at", cutoff)
        .lt("start_at", endExclusive.toISOString())
        .order("id", { ascending: true })
        .limit(pageSize);
      if (cursor) query.gt("id", cursor);
      const { data, error } = await query.abortSignal(signal).returns<FeedMatchRow[]>();
      if (error) throw error;
      if (!data) throw new Error("FEED_PAGE_UNAVAILABLE");
      rows.push(...data);
      if (data.length < pageSize) return rows;
      const last = data[data.length - 1].id;
      if (!last || (cursor && last <= cursor)) throw new Error("FEED_CURSOR_INVALID");
      cursor = last;
    }
  },
);

async function getPublicMatchRow(matchId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("matches")
    .select(MATCH_DETAIL_SELECT)
    .eq("id", matchId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return (data as unknown as DetailMatchRow | null) ?? null;
}

const getCachedPublicProfiles = cache(
  async (serializedIds: string) => {
    const profileIds = serializedIds.split(",").filter(Boolean);

    if (profileIds.length === 0) {
      return [] satisfies DetailProfileRow[];
    }

    const supabase = createPublicServerSupabaseClient();
    const { data, error } = await supabase
      .rpc("beta_profiles", { p_ids: profileIds });

    if (error) {
      throw error;
    }

    return (data ?? []) as DetailProfileRow[];
  },
);

export async function getVisibleFeed(context: Pick<FeedContext, "regionSlug">) {
  // The seven-day window changes at Korean midnight.
  const [data, user] = await Promise.all([
    getCachedFeedRows(context.regionSlug ?? "suwon", kstStartOfDay(Date.now())),
    getServerAuthUser(),
  ]);
  const blocked = new Set<string>();
  if (user) {
    const { data: ids, error } = await (await createServerSupabaseClient()).rpc("beta_hidden_hosts");
    if (error || !Array.isArray(ids)) throw error ?? new Error("HOST_FILTER_UNAVAILABLE");
    for (const id of ids) blocked.add(id);
  }

  return {
    matches: (data ?? []).filter((m) => !blocked.has(m.creator_profile_id)).map(mapMatchRow),
    signedIn: Boolean(user),
  };
}

export async function getFeedDataSource(context: FeedContext): Promise<FeedDataSource> {
  const { matches } = await getVisibleFeed(context);
  return {
    matches, participationRequests: [], profiles: [], regions: REGION_OPTIONS,
  };
}

export async function listMatchesForFeed(
  context: FeedContext,
  preset: Parameters<typeof getFeedMatches>[2],
  referenceNow?: number,
) {
  const source = await getFeedDataSource(context);
  return getFeedMatches(source, context, preset, referenceNow);
}

export async function getMatchDetail(id: string) {
  const snapshot = await getMatchDetailSnapshot(id);

  if (!snapshot) {
    return null;
  }

  return snapshot.matches[0] ?? null;
}

export async function getMatchDetailSnapshot(matchId: string) {
  try {
    assertDatabaseId(matchId);
  } catch {
    return null;
  }
  // Housekeeping runs in the background; never block detail render.
  scheduleMatchLifecycleMaintenance();

  const [matchRow, currentProfile] = await Promise.all([
    getPublicMatchRow(matchId),
    getCurrentProfile(),
  ]);

  if (!matchRow) {
    return null;
  }

  const match = mapMatchRow(matchRow);
  const [profiles, myRequest] = await Promise.all([
    getCachedPublicProfiles(match.creator_profile_id),
    currentProfile ? getMatchPersonalization(matchId, currentProfile.id) : Promise.resolve(null),
  ]);
  const mappedProfiles = profiles.map(mapProfileRow);

  return createAppStateSnapshot({
    currentProfile,
    profiles: mappedProfiles,
    matches: [match],
    requests: myRequest ? [myRequest] : [],
  });
}

async function getMatchPersonalization(matchId: string, currentProfileId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("match_requests")
    .select(MATCH_REQUEST_PERSONALIZATION_SELECT)
    .eq("match_id", matchId)
    .eq("requester_profile_id", currentProfileId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) return null;
  const [request] = await withReleasedContacts(supabase, [mapMatchRequestRow(data as unknown as ActivityMatchRequestRow)]);
  return request;
}
