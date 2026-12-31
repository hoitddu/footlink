import { unstable_cache } from "next/cache";

import { REGION_OPTIONS } from "@/lib/constants";
import { assertDatabaseId } from "@/lib/listing-validation";
import { getFeedMatches } from "@/lib/feed";
import { KST_DAY_MS, kstStartOfDay } from "@/lib/kst";
import { scheduleMatchLifecycleMaintenance } from "@/lib/repositories/lifecycle";
import { getCurrentProfile } from "@/lib/repositories/profiles";
import { createAppStateSnapshot } from "@/lib/repositories/snapshots";
import { createPublicServerSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import { mapMatchRequestRow, mapMatchRow, mapProfileRow } from "@/lib/supabase/mappers";
import {
  MATCH_DETAIL_SELECT,
  MATCH_FEED_SELECT,
  MATCH_REQUEST_PERSONALIZATION_SELECT,
  PROFILE_DETAIL_SELECT,
  type ActivityMatchRequestRow,
  type DetailMatchRow,
  type DetailProfileRow,
  type FeedMatchRow,
} from "@/lib/supabase/selects";
import type { FeedContext, FeedDataSource } from "@/lib/types";

export const FEED_ROWS_CACHE_TAG = "feed-rows-v2";
const FEED_TIMEOUT_MS = 5_000;

const getCachedFeedRows = unstable_cache(
  async (regionSlug: string, todayKst: number) => {
    const supabase = createPublicServerSupabaseClient();
    const endExclusive = new Date(todayKst + 7 * KST_DAY_MS);

    const query = supabase
      .from("matches")
      .select(MATCH_FEED_SELECT)
      .eq("status", "open")
      .eq("listing_type", "mercenary")
      .eq("region_slug", regionSlug)
      .gt("remaining_slots", 0)
      .gt("start_at", new Date().toISOString())
      .lt("start_at", endExclusive.toISOString())
      .order("start_at", { ascending: true })
      .limit(120)
      .abortSignal(AbortSignal.timeout(FEED_TIMEOUT_MS));

    const { data, error } = await query.returns<FeedMatchRow[]>();

    if (error) {
      throw error;
    }

    return data ?? [];
  },
  [FEED_ROWS_CACHE_TAG],
  { revalidate: 20, tags: [FEED_ROWS_CACHE_TAG] },
);

async function getPublicMatchRow(matchId: string) {
  const supabase = createPublicServerSupabaseClient();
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

const getCachedPublicProfiles = unstable_cache(
  async (serializedIds: string) => {
    const profileIds = serializedIds.split(",").filter(Boolean);

    if (profileIds.length === 0) {
      return [] satisfies DetailProfileRow[];
    }

    const supabase = createPublicServerSupabaseClient();
    const { data, error } = await supabase
      .from("profiles")
      .select(PROFILE_DETAIL_SELECT)
      .in("id", profileIds)
      .returns<DetailProfileRow[]>();

    if (error) {
      throw error;
    }

    return data ?? [];
  },
  ["public-profiles-v3"],
  { revalidate: 60 },
);

export async function getFeedDataSource(context: FeedContext): Promise<FeedDataSource> {
  // Start a new cache entry at Korean midnight when the seven-day window changes.
  const data = await getCachedFeedRows(context.regionSlug ?? "suwon", kstStartOfDay(Date.now()));

  return {
    matches: (data ?? []).map(mapMatchRow),
    participationRequests: [],
    profiles: [],
    regions: REGION_OPTIONS,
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

  return data ? mapMatchRequestRow(data as unknown as ActivityMatchRequestRow) : null;
}
