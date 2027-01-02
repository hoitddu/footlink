import { withReleasedContacts } from "@/lib/supabase/released";
import { cache } from "react";

import { REGION_OPTIONS } from "@/lib/constants";
import { assertDatabaseId } from "@/lib/listing-validation";
import { FEED_PAGE_SIZE, parseFeedCursor } from "@/lib/feed-page";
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

const feedFields = MATCH_FEED_SELECT.split(", ");
const getCachedFeedRows = cache(
  async (regionSlug: string | undefined, todayKst: number, cursor?: string) => {
    const after = cursor ? parseFeedCursor(cursor) : null;
    if (cursor && !after) throw new Error("FEED_CURSOR_INVALID");
    const end = new Date(todayKst + 7 * KST_DAY_MS);
    // Use the viewer session so a report restricts this listing for that pair.
    // Anonymous readers still get the public policy, with the same projection.
    const query = (await createServerSupabaseClient()).from("matches").select(MATCH_FEED_SELECT)
      .eq("status", "open").eq("on_hold",false).eq("listing_type", "mercenary")
      .in("region_slug", REGION_OPTIONS.filter(r => !regionSlug || regionSlug === r.slug).map(r => r.slug))
      .gt("start_at",new Date().toISOString()).lt("start_at",end.toISOString())
      .order("start_at").order("id").limit(FEED_PAGE_SIZE + 1);
    // Combine cursor and availability in one expression so proxies cannot drop duplicate or= keys.
    const vacancies = "remaining_slots.gt.0,team_remaining.eq.true";
    query.or(after
      ? `and(or(start_at.gt.${after.start},and(start_at.eq.${after.start},id.gt.${after.id})),or(${vacancies}))`
      : vacancies);
    const {data,error} = await query.abortSignal(AbortSignal.timeout(FEED_TIMEOUT_MS)).returns<FeedMatchRow[]>();
    if (error || !Array.isArray(data)) throw error ?? new Error("FEED_PAGE_UNAVAILABLE");
    const rows = data.slice(0,FEED_PAGE_SIZE);
    const last = rows.at(-1);
    const next = data.length > rows.length && last ? last.start_at+"|"+last.id : undefined;
    if (next && (!parseFeedCursor(next) || next===cursor)) throw new Error("FEED_CURSOR_INVALID");
    return {rows,next};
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

export async function getVisibleFeed(context: Pick<FeedContext, "regionSlug">, cursor?: string) {
  // The seven-day window changes at Korean midnight.
  const [data, user] = await Promise.all([
    getCachedFeedRows(context.regionSlug, kstStartOfDay(Date.now()), cursor),
    getServerAuthUser(),
  ]);
  const blocked = new Set<string>();
  if (user) {
    const { data: ids, error } = await (await createServerSupabaseClient()).rpc("beta_hidden_hosts");
    if (error || !Array.isArray(ids)) throw error ?? new Error("HOST_FILTER_UNAVAILABLE");
    for (const id of ids) blocked.add(id);
  }

  return {
    matches: data.rows.filter(m => !m.on_hold && !blocked.has(m.creator_profile_id)).map(row => {
      // Project again at the JSON boundary even if a test double returns extra fields.
      return mapMatchRow(Object.fromEntries(feedFields.map(key=>[key,row[key as keyof FeedMatchRow]])) as FeedMatchRow);
    }),
    nextCursor:data.next,
    signedIn: Boolean(user),
  };
}

export async function getFeedDataSource(): Promise<FeedDataSource> {
  // The client can switch cities without a new navigation. Every page must cover the same set.
  const { matches, nextCursor } = await getVisibleFeed({});
  return {
    matches, nextCursor, participationRequests: [], profiles: [], regions: REGION_OPTIONS,
  };
}

export async function listMatchesForFeed(
  context: FeedContext,
  preset: Parameters<typeof getFeedMatches>[2],
  referenceNow?: number,
) {
  const source = await getFeedDataSource();
  while (source.nextCursor) {
    const page=await getVisibleFeed({},source.nextCursor);
    source.matches.push(...page.matches);
    source.nextCursor=page.nextCursor;
  }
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
