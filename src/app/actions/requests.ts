"use server";

import { revalidatePath } from "next/cache";

import { invalidateActivitySnapshotServerCache } from "@/lib/activity-snapshot-server-cache";
import { safeAction, createAppError, getAppErrorCode, isAppError, toUserFacingError } from "@/lib/errors";
import { assertDatabaseId, assertRequestAction, validateParticipation } from "@/lib/listing-validation";
import { containsContact } from "@/lib/public-text";
import { ensureMatchLifecycleMaintenance } from "@/lib/repositories/lifecycle";
import { requireCurrentProfile } from "@/lib/repositories/profiles";
import { markNotificationsRead } from "@/lib/repositories/requests";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SubmitParticipationInput } from "@/lib/types";

type WorkflowRPC =
  | "apply_to_match"
  | "apply_to_match_role"
  | "accept_match_request"
  | "confirm_match_request"
  | "withdraw_match_request"
  | "reject_match_request"
  | "request_match_cancellation"
  | "cancel_match_request_confirmation";

function refreshMatch(matchId: string, capacityChanged: boolean) {
  if (capacityChanged) {
    revalidatePath("/home");
  }
  revalidatePath("/activity");
  revalidatePath("/notifications");
  revalidatePath(`/match/${matchId}`);
}

async function transition(name: WorkflowRPC, parameters: Record<string, string | number | null>) {
  const supabase = await createServerSupabaseClient();
  const { data: id, error } = await supabase.rpc(name, parameters);
  if (error) {
    const code = getAppErrorCode(error);
    if (code) throw createAppError(code);
    switch (error.message) {
      case "MATCH_NOT_OPEN":
        throw createAppError("MATCH_CLOSED");
      default:
        throw new Error("처리 결과를 확인하려면 내 활동을 새로 불러와 주세요.");
    }
  }

  const { data: request, error: readError } = await supabase.from("match_requests")
    .select("id, match_id, requester_profile_id, host_profile_id").eq("id", id).single();
  if (readError || !request) throw new Error("처리 결과를 내 활동에서 다시 확인해 주세요.");
  const capacityChanged = name === "confirm_match_request" || name === "cancel_match_request_confirmation";
  const affected = [request.requester_profile_id, request.host_profile_id];
  if (name === "confirm_match_request") {
    // The last confirmation can simultaneously expire several other requests.
    const { data } = await supabase.from("match_requests").select("requester_profile_id")
      .eq("match_id", request.match_id).eq("status", "expired");
    for (const row of data ?? []) affected.push(row.requester_profile_id);
  }
  invalidateActivitySnapshotServerCache(affected);
  if (name === "cancel_match_request_confirmation" || name === "request_match_cancellation") {
    revalidatePath("/ops");
    revalidatePath("/attendance");
  }
  refreshMatch(request.match_id, capacityChanged);
  return { id: String(request.id), match_id: String(request.match_id) };
}

export async function submitParticipationAction(input: SubmitParticipationInput) {
  return safeAction(async () => {
    const error = validateParticipation(input);
    if (error) throw new Error(error);
    assertDatabaseId(input.matchId);
    return transition(input.requestRole ? "apply_to_match_role" : "apply_to_match", {
      ...(input.requestRole ? { p_request_role: input.requestRole } : {}),
      p_terms_version: input.termsVersion ?? null, p_match_id: input.matchId, p_requested_count: input.requestedCount, p_message: input.message.trim() || null,
    });
  });
}

function decision(requestId: string, hostNote?: string) {
  assertRequestAction(requestId, hostNote);
  if (hostNote && containsContact(hostNote)) throw createAppError("PRIVATE_TEXT");
  return { p_request_id: requestId, p_host_note: hostNote?.trim() || null };
}

export async function acceptParticipationAction(requestId: string, hostNote?: string) {
  return safeAction(async () => {
    return transition("accept_match_request", decision(requestId, hostNote));
  });
}

export async function confirmParticipationAction(requestId: string, hostNote?: string) {
  return safeAction(async () => {
    return transition("confirm_match_request", decision(requestId, hostNote));
  });
}

export async function cancelParticipationConfirmationAction(requestId: string, hostNote?: string) {
  return safeAction(async () => {
    return transition("cancel_match_request_confirmation", decision(requestId, hostNote));
  });
}

export async function requestCancellationAction(requestId: string) {
  return safeAction(async () => {
    assertRequestAction(requestId);
    return transition("request_match_cancellation", { p_request_id: requestId });
  });
}

export async function rejectParticipationAction(requestId: string, hostNote?: string) {
  return safeAction(async () => {
    return transition("reject_match_request", decision(requestId, hostNote));
  });
}

export async function withdrawParticipationAction(requestId: string) {
  return safeAction(async () => {
    assertRequestAction(requestId);
    return transition("withdraw_match_request", { p_request_id: requestId });
  });
}

export async function cancelEntireMatchAction(matchId: string) {
  return safeAction(async () => {
    assertDatabaseId(matchId);
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.rpc("cancel_entire_match", { p_match_id: matchId });
    if (error) throw new Error("경기를 취소하지 못했어요. 모집 상태와 경기 시간을 확인해 주세요.");
    const { data } = await supabase.from("match_requests")
      .select("requester_profile_id, host_profile_id").eq("match_id", matchId);
    const profile = await requireCurrentProfile();
    invalidateActivitySnapshotServerCache([profile.id, ...(data ?? []).map((row) => row.requester_profile_id)]);
    refreshMatch(matchId, true);
  });
}

export async function dismissParticipationRequestAction(requestId: string) {
  return safeAction(async () => {
    try {
      assertRequestAction(requestId);
      const currentProfile = await requireCurrentProfile();
      // The client may already display an expiry that happened while the page was open.
      await ensureMatchLifecycleMaintenance();
      const supabase = await createServerSupabaseClient();
      const { data: request, error: requestError } = await supabase
        .from("match_requests")
        .select("id, match_id, requester_profile_id, status")
        .eq("id", requestId)
        .returns<{ id: string; match_id: string; requester_profile_id: string; status: string }[]>()
        .single();

      if (requestError) {
        throw requestError;
      }

      if (request.requester_profile_id !== currentProfile.id) {
        throw new Error("본인의 참여 요청만 삭제할 수 있습니다.");
      }

      if (!["rejected", "withdrawn", "expired"].includes(request.status)) {
        throw new Error("이미 종료된 요청만 삭제할 수 있습니다.");
      }

      const { error: dismissError } = await supabase.from("request_activity_dismissals").upsert(
        {
          profile_id: currentProfile.id,
          request_id: request.id,
          dismissed_at: new Date().toISOString(),
        },
        { onConflict: "profile_id,request_id" },
      );

      if (dismissError) {
        throw dismissError;
      }

      invalidateActivitySnapshotServerCache(currentProfile.id);
      revalidatePath("/activity");

      return request.id;
    } catch (error) {
      if (isAppError(error)) {
        throw error;
      }

      throw toUserFacingError(error, "참여 요청 기록을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
  });
}

export async function markNotificationsReadAction(notificationIds: string[]) {
  try {
    if (!Array.isArray(notificationIds) || notificationIds.length > 40) {
      throw new Error("알림 목록을 새로고침해 주세요.");
    }
    for (const id of notificationIds) {
      if (typeof id !== "string" || !/^(host|accepted|confirmed|rejected|expired|cancelreq|withdrawn|reminder)-/.test(id)) {
        throw new Error("알림 목록을 새로고침해 주세요.");
      }
      assertDatabaseId(id.slice(id.indexOf("-") + 1));
    }
    await markNotificationsRead([...new Set(notificationIds)]);

    revalidatePath("/notifications");
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }

    throw toUserFacingError(error, "알림 읽음 처리에 실패했습니다. 잠시 후 다시 시도해 주세요.");
  }
}
