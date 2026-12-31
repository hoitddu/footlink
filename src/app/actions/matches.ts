"use server";

import { revalidatePath, revalidateTag } from "next/cache";

import { invalidateActivitySnapshotServerCache } from "@/lib/activity-snapshot-server-cache";
import { createAppError, isAppError, toUserFacingError } from "@/lib/errors";
import { FEED_ROWS_CACHE_TAG } from "@/lib/repositories/matches";
import { normalizeContactValue } from "@/lib/contact";
import { assertDatabaseId, validateListing } from "@/lib/listing-validation";
import { requireCurrentProfile } from "@/lib/repositories/profiles";
import { mapMatchRow } from "@/lib/supabase/mappers";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  MATCH_CREATE_RETURN_SELECT,
  type CreateMatchReturnRow,
} from "@/lib/supabase/selects";
import type { CreateMatchInput } from "@/lib/types";

export async function createMatchAction(input: CreateMatchInput) {
  try {
    const errorMessage = validateListing(input);
    if (errorMessage) {
      throw new Error(errorMessage);
    }

    const currentProfile = await requireCurrentProfile();
    const normalizedContactValue = normalizeContactValue(input.contact_type, input.contact_link);
    const title = input.title.trim();
    const address = input.address.trim();
    const supabase = await createServerSupabaseClient();
    const now = new Date().toISOString();
    const duplicateCutoff = new Date(Date.now() - 15_000).toISOString();

    const { data: duplicateRows, error: duplicateLookupError } = await supabase
      .from("matches")
      .select(MATCH_CREATE_RETURN_SELECT)
      .eq("creator_profile_id", currentProfile.id)
      .eq("listing_type", input.listing_type)
      .eq("sport_type", input.sport_type)
      .eq("title", title)
      .eq("address", address)
      .eq("start_at", input.start_at)
      .eq("duration_minutes", input.duration_minutes)
      .eq("fee", input.fee)
      .eq("total_slots", input.total_slots)
      .eq("remaining_slots", input.remaining_slots)
      .eq("contact_type", input.contact_type)
      .eq("contact_link", normalizedContactValue)
      .gte("created_at", duplicateCutoff)
      .in("status", ["open", "matched"])
      .order("created_at", { ascending: false })
      .limit(1)
      .returns<CreateMatchReturnRow[]>();

    if (duplicateLookupError) {
      throw duplicateLookupError;
    }

    const duplicateRow = duplicateRows?.[0];

    if (duplicateRow) {
      invalidateActivitySnapshotServerCache(currentProfile.id);
      return mapMatchRow(duplicateRow);
    }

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
      contact_type: input.contact_type,
      creator_profile_id: currentProfile.id,
      contact_link: normalizedContactValue,
      note: input.note.trim() || null,
      status: "open" as const,
      created_at: now,
      updated_at: now,
    };

    const { data, error } = await supabase
      .from("matches")
      .insert(payload)
      .select(MATCH_CREATE_RETURN_SELECT)
      .single();

    if (error) {
      throw error;
    }

    const match = mapMatchRow(data as unknown as CreateMatchReturnRow);

    invalidateActivitySnapshotServerCache(currentProfile.id);

    revalidateTag(FEED_ROWS_CACHE_TAG, "max");
    revalidatePath("/home");
    revalidatePath("/activity");
    revalidatePath(`/match/${match.id}`);

    return match;
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }

    throw toUserFacingError(error, "매치를 올리지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}

export async function cancelMatchAction(matchId: string) {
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

    revalidateTag(FEED_ROWS_CACHE_TAG, "max");
    revalidatePath("/home");
    revalidatePath("/activity");
    revalidatePath(`/match/${matchId}`);

    return { id: matchId };
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }

    throw toUserFacingError(error, "모집을 마감하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}
