"use server";

import { revalidatePath } from "next/cache";

import { invalidateActivitySnapshotServerCache } from "@/lib/activity-snapshot-server-cache";
import { safeAction, createAppError, isAppError, toUserFacingError } from "@/lib/errors";
import { normalizeContactValue } from "@/lib/contact";
import { assertDatabaseId, validateListing, validateVenueTerms } from "@/lib/listing-validation";
import { requireCurrentProfile } from "@/lib/repositories/profiles";
import { listingTemplate, type EditTarget } from "@/lib/listing-template";
import { mapMatchRow } from "@/lib/supabase/mappers";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  MATCH_CREATE_RETURN_SELECT,
  MATCH_DETAIL_SELECT,
  type DetailMatchRow,
  type CreateMatchReturnRow,
} from "@/lib/supabase/selects";
import type { CreateMatchInput } from "@/lib/types";

export async function createMatchAction(input: CreateMatchInput, edit?: EditTarget) {
  return safeAction(async () => {
    try {
      const errorMessage = validateListing(input) ?? validateVenueTerms(input);
      if (errorMessage) {
        throw new Error(errorMessage);
      }

      const currentProfile = await requireCurrentProfile();
      const normalizedContactValue = normalizeContactValue(input.contact_type, input.contact_link);
      const title = input.title.trim();
      const address = input.address.trim();
      const supabase = await createServerSupabaseClient();
      const payload = {
        title,
        address,
        lat: input.lat,
        lng: input.lng,
        region_slug: input.region_slug,
        sport_type: input.sport_type,
        futsal_format: input.futsal_format ?? null,
        mode: input.mode,
        listing_type: input.listing_type,
        start_at: input.start_at,
        duration_minutes: input.duration_minutes,
        fee: input.fee,
        total_slots: input.total_slots,
        remaining_slots: input.remaining_slots,
        min_group_size: input.min_group_size,
        max_group_size: input.max_group_size,
        skill_level: input.skill_level,
        position_targets: input.position_targets,
        position_slots: input.position_slots ?? {},
        team_fee: input.team_fee ?? null,
        contact_type: input.contact_type,
        creator_profile_id: currentProfile.id,
        contact_link: normalizedContactValue,
        note: input.note.trim() || null,
        status: "open" as const,
        venue_confirmed: input.venue_confirmed,
        setting: input.setting,
        settlement: input.settlement,
        venue_rules: input.venue_rules,
        cancel_policy: input.cancel_policy,
      };

      if (edit) {
        assertDatabaseId(edit.id);
        if (!Number.isSafeInteger(edit.version) || edit.version < 1) throw createAppError("LISTING_LOCKED");
      }
      const { data: id, error: publishError } = edit
        ? await supabase.rpc("edit_listing", { p_match_id: edit.id, p_version: edit.version, p_listing: payload })
        : await supabase.rpc("beta_publish", { p_listing: payload });
      if (publishError) throw publishError;
      const { data, error } = await supabase
        .from("matches")
        .select(MATCH_CREATE_RETURN_SELECT)
        .eq("id", id)
        .single();

      if (error) {
        throw error;
      }

      const match = mapMatchRow(data as unknown as CreateMatchReturnRow);

      invalidateActivitySnapshotServerCache(currentProfile.id);

      revalidatePath("/home");
      revalidatePath("/activity");
      revalidatePath("/ops");
      revalidatePath(`/match/${match.id}`);

      return match;
    } catch (error) {
      if (isAppError(error)) {
        throw error;
      }

      throw toUserFacingError(error, "매치를 올리지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
  });
}

export async function cancelMatchAction(matchId: string) {
  return safeAction(async () => {
    try {
      assertDatabaseId(matchId);
      const currentProfile = await requireCurrentProfile();
      const supabase = await createServerSupabaseClient();
      const { error } = await supabase.rpc("cancel_host_match", {
        p_match_id: matchId,
      });

      if (error) {
        if (error.message === "MATCH_DELETE_HAS_ACCEPTED_REQUESTS") {
          throw createAppError("MATCH_DELETE_HAS_ACCEPTED_REQUESTS");
        }

        throw error;
      }

      invalidateActivitySnapshotServerCache(currentProfile.id);

      revalidatePath("/home");
      revalidatePath("/activity");
      revalidatePath("/ops");
      revalidatePath(`/match/${matchId}`);

      return { id: matchId };
    } catch (error) {
      if (isAppError(error)) {
        throw error;
      }

      throw toUserFacingError(error, "모집을 마감하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
  });
}


export async function reopenMatchAction(matchId: string) {
  return safeAction(async () => {
    assertDatabaseId(matchId);
    const profile = await requireCurrentProfile();
    const db = await createServerSupabaseClient();
    const { error, data } = await db.rpc("reopen_match", { p_match_id: matchId });
    if (error || data !== matchId) throw toUserFacingError(error, "남은 자리와 경기 상태를 다시 확인해 주세요.");
    invalidateActivitySnapshotServerCache(profile.id);
    for (const path of ["/home", "/activity", "/ops", "/match/" + matchId]) revalidatePath(path);
    return { id: matchId };
  });
}

export async function listingDraftsAction(ownerId: string, sourceId?: string, editing = false) {
  return safeAction(async () => {
    const profile = await requireCurrentProfile();
    if (ownerId !== profile.id) throw createAppError("AUTH_REQUIRED");
    if (sourceId) assertDatabaseId(sourceId);
    const db = await createServerSupabaseClient();
    const query = db.from("matches").select(MATCH_DETAIL_SELECT)
      .eq("creator_profile_id", profile.id).eq("on_hold", false)
      .eq("venue_confirmed", true).eq("settlement", "onsite")
      .neq("status", "cancelled").order("start_at", { ascending: false });
    const { data, error } = await (sourceId ? query.eq("id", sourceId).limit(1)
      : query.lt("start_at", new Date().toISOString()).limit(5))
      .abortSignal(AbortSignal.timeout(5000)).returns<DetailMatchRow[]>();
    if (error || !data) throw new Error("LISTING_UNAVAILABLE");
    if (editing) {
      if (!sourceId || data[0]?.status !== "open" || Date.parse(data[0].start_at) <= Date.now())
        throw createAppError("LISTING_LOCKED");
      const { data: requests, error } = await db.from("match_requests").select("id")
        .eq("match_id", sourceId).limit(1);
      if (error || !requests || requests.length) throw createAppError("LISTING_LOCKED");
    }
    return data.map(row => listingTemplate(mapMatchRow(row), editing));
  });
}

export async function reviewVenueAction(id: string, version: number, verified: boolean) {
  assertDatabaseId(id);
  if (!Number.isSafeInteger(version) || version < 1 || typeof verified !== "boolean") return false;
  const db = await createServerSupabaseClient();
  const { data, error } = await db.rpc("review_venue", {
    p_match_id: id, p_version: version, p_verified: verified,
  });
  if (error || data !== true) return false;
  revalidatePath("/ops");
  revalidatePath("/match/" + id);
  return true;
}
