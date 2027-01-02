import { canReopen, hasRoleSpace, hasVacancy } from "@/lib/recruitment";
import { contactWindow, projectLifecycle } from "@/lib/lifecycle";
import { createDemoSeed } from "@/lib/demo-state/seed";
import { normalizeContactValue } from "@/lib/contact";
import { isPastKoreaDateTime } from "@/lib/utils";
import type {
  AppNotification,
  CreateMatchInput,
  DemoAppState,
  Match,
  ParticipationRequest,
  ParticipationStatus,
  Profile,
  SubmitParticipationInput,
} from "@/lib/types";

const duplicateBlockingStatuses: ParticipationStatus[] = ["pending", "accepted", "confirmed"];
const dismissibleParticipationStatuses: ParticipationStatus[] = ["rejected", "withdrawn", "expired"];

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function cloneState(state: DemoAppState): DemoAppState {
  return {
    currentProfileId: state.currentProfileId,
    matches: state.matches.map((match) => ({ ...match })),
    participationRequests: state.participationRequests.map((request) => ({ ...request })),
    notifications: state.notifications.map((notification) => ({ ...notification })),
    profiles: state.profiles.map((profile) => ({
      ...profile,
      preferred_regions: [...profile.preferred_regions],
    })),
    regions: state.regions.map((region) => ({ ...region })),
  };
}

function getCurrentProfile(state: DemoAppState) {
  const profile = state.profiles.find((item) => item.id === state.currentProfileId);

  if (!profile) {
    throw new Error("현재 데모 사용자를 찾을 수 없습니다.");
  }

  return profile;
}

function getMatch(state: DemoAppState, matchId: string) {
  const match = state.matches.find((item) => item.id === matchId);

  if (!match) {
    throw new Error("매치를 찾을 수 없습니다.");
  }

  return match;
}

function getRequest(state: DemoAppState, requestId: string) {
  const request = state.participationRequests.find((item) => item.id === requestId);

  if (!request) {
    throw new Error("참가 요청을 찾을 수 없습니다.");
  }

  return request;
}

function assertProfileExists(state: DemoAppState, profileId: string) {
  if (!state.profiles.some((profile) => profile.id === profileId)) {
    throw new Error("데모 사용자를 찾을 수 없습니다.");
  }
}

function getProfile(state: DemoAppState, profileId: string) {
  const profile = state.profiles.find((item) => item.id === profileId);

  if (!profile) {
    throw new Error("프로필을 찾을 수 없습니다.");
  }

  return profile;
}

function clearRequestNotifications(state: DemoAppState, requestId: string) {
  state.notifications = state.notifications.filter((item) => item.related_request_id !== requestId);
}

function pushNotification(
  state: DemoAppState,
  notification: Omit<AppNotification, "id" | "created_at">,
) {
  // Like the connected inbox, show the current decision, not obsolete calls to action.
  // A reminder or a cancellation request leaves the player's existing status intact.
  if (notification.related_request_id && notification.kind !== "contact_reminder" &&
      notification.kind !== "cancellation_requested") {
    clearRequestNotifications(state, notification.related_request_id);
  }
  state.notifications = [
    {
      id: createId("notification"),
      created_at: new Date().toISOString(),
      ...notification,
    },
    ...state.notifications,
  ];
}

function getAllowedRequestCount(match: Match) {
  if (match.mode === "team") {
    return { min: 1, max: 1 };
  }

  return {
    min: match.min_group_size,
    max: Math.min(match.max_group_size, Math.max(match.remaining_slots, 1)),
  };
}

function findActiveParticipation(state: DemoAppState, matchId: string, requesterProfileId: string) {
  return state.participationRequests.find(
    (request) =>
      request.match_id === matchId &&
      request.requester_profile_id === requesterProfileId &&
      duplicateBlockingStatuses.includes(request.status),
  );
}

function closeOpenRequests(state: DemoAppState, matchId: string, keptRequestId: string) {
  const now = new Date().toISOString();

  state.participationRequests = state.participationRequests.map((request) => {
    if (
      request.match_id !== matchId ||
      request.id === keptRequestId ||
      !["pending", "accepted"].includes(request.status)
    ) {
      return request;
    }

    const match = state.matches.find((item) => item.id === matchId);
    if (match && hasRoleSpace(match, request.request_role, request.requested_count)) return request;
    pushNotification(state, {
      profile_id: request.requester_profile_id,
      kind: "request_expired",
      title: "참가 신청이 종료됐어요",
      body: `${match?.title ?? "경기"} 신청한 자리가 마감됐어요.`,
      href: `/activity?tab=requests&highlight=${request.id}`,
      related_match_id: matchId,
      related_request_id: request.id,
    });
    return {
      ...request,
      status: "expired",
      accepted_contact_link: null,
      shared_at: null,
      decided_at: now,
      updated_at: now,
      host_note: request.host_note ?? "정원이 모두 마감됐습니다.",
    };
  });
}

export function validateDemoState(value: unknown): value is DemoAppState {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<DemoAppState>;

  return (
    typeof candidate.currentProfileId === "string" &&
    Array.isArray(candidate.matches) &&
    Array.isArray(candidate.participationRequests) &&
    Array.isArray(candidate.notifications) &&
    Array.isArray(candidate.profiles) &&
    Array.isArray(candidate.regions)
  );
}

export function switchProfile(state: DemoAppState, profileId: string) {
  assertProfileExists(state, profileId);
  return {
    ...cloneState(state),
    currentProfileId: profileId,
  };
}

export function updateCurrentProfile(
  state: DemoAppState,
  updates: Partial<
    Pick<
      Profile,
      | "nickname"
      | "preferred_mode"
      | "preferred_regions"
      | "preferred_sport"
      | "skill_level"
      | "age"
      | "open_chat_link"
      | "phone_number"
      | "default_contact_type"
    >
  >,
) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);

  Object.assign(currentProfile, updates);

  return next;
}

export function createMatch(state: DemoAppState, input: CreateMatchInput, edit?: { id: string; version: number }) {
  if (isPastKoreaDateTime(input.start_at)) {
    throw new Error("MATCH_START_IN_PAST");
  }

  const normalizedContactValue = normalizeContactValue(input.contact_type, input.contact_link);

  if (!normalizedContactValue) {
    throw new Error("연락 정보를 입력해 주세요.");
  }

  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const createdAt = new Date().toISOString();
  const previous = edit && getMatch(next, edit.id);
  if (edit && (!previous || previous.creator_profile_id !== currentProfile.id || previous.status !== "open" ||
      previous.on_hold || isPastKoreaDateTime(previous.start_at) || (previous.terms_version ?? 1) !== edit.version ||
      next.participationRequests.some(row => row.match_id === edit.id))) throw new Error("LISTING_LOCKED");
  if (next.matches.some(row => row.creator_profile_id === currentProfile.id && row.id !== edit?.id &&
      row.start_at === input.start_at && row.sport_type === input.sport_type && row.title.trim() === input.title.trim() &&
      (row.status === "open" || row.status === "matched"))) throw new Error("LISTING_DUPLICATE");
  const createdMatch: Match = {
    ...input,
    position_remaining: { ...input.position_slots },
    team_remaining: input.team_fee != null,
    venue_verified: false,
    terms_version: (edit?.version ?? 0) + 1,
    contact_link: normalizedContactValue,
    id: previous?.id ?? createId("match"),
    creator_profile_id: currentProfile.id,
    status: "open",
    created_at: previous?.created_at ?? createdAt,
    updated_at: createdAt,
  };

  next.matches = [createdMatch, ...next.matches.filter(row => row.id !== createdMatch.id)];

  return { state: next, match: createdMatch };
}

export function cancelMatch(state: DemoAppState, matchId: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const match = getMatch(next, matchId);

  if (match.creator_profile_id !== currentProfile.id) {
    throw new Error("내가 만든 모집만 마감할 수 있습니다.");
  }

  if (match.on_hold || match.status !== "open") {
    throw new Error("이미 마감된 모집입니다.");
  }

  const hasAcceptedRequest = next.participationRequests.some(
    (request) => request.match_id === match.id && request.status === "accepted",
  );

  if (hasAcceptedRequest) {
    throw new Error("이미 수락된 참가자가 있는 모집은 마감할 수 없습니다.");
  }

  const now = new Date().toISOString();
  match.status = "matched";
  match.updated_at = now;

  next.participationRequests = next.participationRequests.map((request) => {
    if (request.match_id !== match.id || request.status !== "pending") {
      return request;
    }

    pushNotification(next, {
      profile_id: request.requester_profile_id,
      kind: "request_rejected",
      title: "모집이 마감됐어요",
      body: `${match.title} 모집이 끝나 참가가 확정되지 않았어요.`,
      href: `/activity?tab=requests&highlight=${request.id}`,
      related_match_id: match.id,
      related_request_id: request.id,
    });
    return {
      ...request,
      status: "rejected",
      host_note: request.host_note ?? "모집자가 모집을 마감했습니다.",
      decided_at: now,
      updated_at: now,
    };
  });

  return { state: next, match };
}

export function reopenMatch(state: DemoAppState, matchId: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const match = getMatch(next, matchId);
  if (next.currentProfileId !== match.creator_profile_id || !canReopen(match, Date.now())) {
    throw new Error("재모집할 수 없는 경기입니다.");
  }
  match.status = "open";
  match.updated_at = new Date().toISOString();
  return { state: next, match };
}

export function submitParticipation(state: DemoAppState, input: SubmitParticipationInput) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const match = getMatch(next, input.matchId);
  const host = getProfile(next, match.creator_profile_id);

  if (match.creator_profile_id === currentProfile.id) {
    throw new Error("내가 만든 매치에는 참가 요청을 보낼 수 없습니다.");
  }

  if (match.on_hold || match.status !== "open") {
    throw new Error("이미 마감된 매치입니다.");
  }

  const existing = findActiveParticipation(next, match.id, currentProfile.id);

  if (existing) {
    throw new Error("이미 진행 중인 참가 요청이 있습니다.");
  }

  const requestedCount = input.requestedCount;
  const allowed = getAllowedRequestCount(match);

  if (!Number.isInteger(requestedCount) || requestedCount < allowed.min || requestedCount > allowed.max) {
    throw new Error("요청 가능한 인원 수가 아닙니다.");
  }

  if (!hasRoleSpace(match, input.requestRole, requestedCount)) {
    throw new Error("남은 자리보다 많은 인원을 요청할 수 없습니다.");
  }

  const now = new Date().toISOString();
  const createdRequest: ParticipationRequest = {
    id: createId("request"),
    match_id: match.id,
    requester_profile_id: currentProfile.id,
    host_profile_id: match.creator_profile_id,
    entry_channel: match.contact_type,
    request_role: input.requestRole ?? null,
    requested_count: requestedCount,
    message: input.message.trim(),
    status: "pending",
    single_step: true,
    created_at: now,
    updated_at: now,
  };

  next.participationRequests = [createdRequest, ...next.participationRequests];
  pushNotification(next, {
    profile_id: host.id,
    kind: "host_request_received",
    title: "새 참가 요청이 도착했어요",
    body: `${currentProfile.nickname}님이 ${match.title}에 참가를 요청했어요.`,
    href: `/activity?tab=listings&highlight=${match.id}`,
    related_match_id: match.id,
    related_request_id: createdRequest.id,
  });

  return { state: next, request: createdRequest };
}

export function acceptParticipation(state: DemoAppState, requestId: string, hostNote?: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const request = getRequest(next, requestId);

  if (request.host_profile_id !== currentProfile.id) {
    throw new Error("모집자만 요청을 수락할 수 있습니다.");
  }

  if (request.status !== "pending" || request.single_step !== false) {
    throw new Error("수락할 수 없는 요청 상태입니다.");
  }

  const match = getMatch(next, request.match_id);
  const requester = getProfile(next, request.requester_profile_id);
  const acceptedContactValue = normalizeContactValue(match.contact_type, match.contact_link);
  if (!acceptedContactValue) {
    throw new Error("CONTACT_LINK_REQUIRED");
  }

  if (match.on_hold || match.status !== "open") {
    throw new Error("이미 마감된 매치입니다.");
  }

  if (!hasRoleSpace(match, request.request_role, request.requested_count)) {
    throw new Error("남은 자리가 부족합니다.");
  }

  request.status = "accepted";
  request.decided_at = new Date().toISOString();
  request.updated_at = request.decided_at;
  request.host_note = hostNote?.trim() || request.host_note;
  request.accepted_contact_link = null;
  request.shared_at = request.decided_at;

  pushNotification(next, {
    profile_id: requester.id,
    kind: "request_accepted",
    title: "참가 요청을 검토하고 있어요",
    body: `${currentProfile.nickname}님이 ${match.title} 검토를 시작했어요.`,
    href: `/activity?tab=requests&highlight=${request.id}&flash=accepted`,
    related_match_id: match.id,
    related_request_id: request.id,
  });

  return { state: next, request };
}

export function confirmParticipation(state: DemoAppState, requestId: string, hostNote?: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const request = getRequest(next, requestId);

  if (request.host_profile_id !== currentProfile.id) {
    throw new Error("모집자만 최종 확정할 수 있습니다.");
  }

  if (!(request.status === "accepted" || (request.status === "pending" && request.single_step !== false))) {
    throw new Error("최종 확정할 수 없는 요청 상태입니다.");
  }

  const requester = getProfile(next, request.requester_profile_id);
  const match = getMatch(next, request.match_id);
  const now = new Date().toISOString();

  if (match.on_hold || match.status !== "open") {
    throw new Error("이미 마감된 매치입니다.");
  }

  if (!hasRoleSpace(match, request.request_role, request.requested_count)) {
    throw new Error("남은 자리가 부족합니다.");
  }

  const contactValue = normalizeContactValue(match.contact_type, match.contact_link);
  if (!contactValue) throw new Error("CONTACT_LINK_REQUIRED");
  request.accepted_contact_link = contactValue;
  request.shared_at = now;
  const role = request.request_role;
  if (role === "team") {
    match.team_remaining = false;
  } else {
    match.remaining_slots -= request.requested_count;
    if (role) match.position_remaining = {
      ...match.position_remaining, [role]: (match.position_remaining?.[role] ?? 0) - request.requested_count,
    };
  }
  match.updated_at = now;
  if (!hasVacancy(match)) match.status = "matched";
  closeOpenRequests(next, match.id, request.id);

  request.status = "confirmed";
  request.decided_at = now;
  request.updated_at = now;
  request.host_note = hostNote?.trim() || request.host_note;

  pushNotification(next, {
    profile_id: requester.id,
    kind: "request_confirmed",
    title: "참가가 최종 확정됐어요",
    body: `${currentProfile.nickname}님이 ${match.title} 참가를 최종 확정했어요.`,
    href: `/activity?tab=requests&highlight=${request.id}&flash=confirmed`,
    related_match_id: match.id,
    related_request_id: request.id,
  });

  return { state: next, request };
}

export function requestCancellation(state: DemoAppState, requestId: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const request = getRequest(next, requestId);
  const match = getMatch(next, request.match_id);
  if (request.requester_profile_id !== next.currentProfileId || request.status !== "confirmed" ||
      !["open", "matched"].includes(match.status)) {
    throw new Error("경기 시작 전 본인이 확정한 자리만 취소 요청할 수 있어요.");
  }
  if (request.cancellation_requested_at) return { state: next, request };
  request.cancellation_requested_at = new Date().toISOString();
  request.updated_at = request.cancellation_requested_at;
  pushNotification(next, {
    profile_id: request.host_profile_id, kind: "cancellation_requested", title: "참가 취소 요청이 있어요",
    body: `${match.title} 참가자가 취소를 요청했어요.`,
    href: `/activity?tab=listings&highlight=${match.id}`, related_match_id: match.id, related_request_id: request.id,
  });
  return { state: next, request };
}

export function cancelParticipationConfirmation(state: DemoAppState, requestId: string, hostNote?: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const request = getRequest(next, requestId);
  const match = getMatch(next, request.match_id);
  if (request.host_profile_id !== next.currentProfileId || match.creator_profile_id !== next.currentProfileId ||
      request.status !== "confirmed" || !request.cancellation_requested_at ||
      !["open", "matched"].includes(match.status) ||
      (request.request_role === "team" ? match.team_remaining : match.remaining_slots + request.requested_count > match.total_slots)) {
    throw new Error("취소 요청과 현재 경기 상태를 확인해 주세요.");
  }
  const now = new Date().toISOString();
  request.status = "withdrawn";
  request.decided_at = now;
  request.updated_at = now;
  request.host_note = hostNote?.trim() || "참가 취소가 승인됐어요.";
  request.accepted_contact_link = null;
  request.shared_at = null;
  // Only a capacity-driven closure reopens automatically.
  if (!hasVacancy(match)) match.status = "open";
  const role = request.request_role;
  if (role === "team") {
    match.team_remaining = true;
  } else {
    match.remaining_slots += request.requested_count;
    if (role) match.position_remaining = {
      ...match.position_remaining, [role]: (match.position_remaining?.[role] ?? 0) + request.requested_count,
    };
  }
  match.updated_at = now;
  pushNotification(next, {
    profile_id: request.requester_profile_id, kind: "cancellation_approved", title: "참가 취소 승인",
    body: `${match.title} 참가가 취소됐어요.`, href: `/activity?tab=requests&highlight=${request.id}`,
    related_match_id: match.id, related_request_id: request.id,
  });
  return { state: next, request };
}

export function cancelEntireMatch(state: DemoAppState, matchId: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const match = getMatch(next, matchId);
  if (match.creator_profile_id !== next.currentProfileId || !["open", "matched"].includes(match.status)) {
    throw new Error("경기 시작 전 모집자만 경기를 취소할 수 있어요.");
  }
  match.status = "cancelled";
  match.updated_at = new Date().toISOString();
  for (const row of next.participationRequests) {
    if (row.match_id !== matchId || !["pending", "accepted", "confirmed"].includes(row.status)) continue;
    row.status = "expired";
    row.accepted_contact_link = null;
    row.shared_at = null;
    row.decided_at = match.updated_at;
    row.updated_at = match.updated_at;
    row.host_note = "모집자가 경기 전체를 취소했습니다.";
    pushNotification(next, {
      profile_id: row.requester_profile_id, kind: "request_expired", title: "경기 취소",
      body: `${match.title} 경기가 취소됐어요. 방문하지 마세요.`, href: `/activity?tab=requests&highlight=${row.id}`,
      related_match_id: match.id, related_request_id: row.id,
    });
  }
  return { state: next, match };
}

export function sweepDemoLifecycle(state: DemoAppState, now: number) {
  const next = projectLifecycle(state, now);
  // A stored demo can still have a host prompt for a withdrawn or started game.
  const requests = new Map(next.participationRequests.map((row) => [row.id, row]));
  const matches = new Map(next.matches.map((match) => [match.id, match]));
  const notifications = next.notifications.filter((item) => {
    if (!item.related_request_id) return true;
    const row = requests.get(item.related_request_id);
    if (!row || (row.requester_dismissed && item.profile_id === row.requester_profile_id)) return false;
    if (item.kind === "host_request_received") return row.status === "pending";
    if (item.kind === "contact_reminder" || item.kind === "request_accepted") return row.status === "accepted";
    if (item.kind === "request_confirmed" || item.kind === "cancellation_requested") {
      const match = matches.get(row.match_id);
      return row.status === "confirmed" && match && Date.parse(match.start_at) > now;
    }
    return true;
  });
  let result = notifications.length === next.notifications.length ? next : { ...next, notifications };
  function notify(row: ParticipationRequest, reminder: boolean) {
    const kind = reminder ? "contact_reminder" : "request_expired";
    if (row.requester_dismissed) return;
    if (result.notifications.some((n) => n.kind === kind && n.related_request_id === row.id)) return;
    if (result === state) result = { ...state };
    pushNotification(result, {
      profile_id: reminder ? row.host_profile_id : row.requester_profile_id,
      kind, title: reminder ? "이전 신청 확정 기한 확인" : "신청 종료",
      body: `${matches.get(row.match_id)?.title ?? "경기"} · ${reminder
        ? "검토 시작 후 30분이 지났어요. 자리 확정 여부를 확인해 주세요."
        : row.host_note ?? "신청이 종료됐어요."}`,
      href: reminder ? `/activity?tab=listings&highlight=${row.match_id}` : `/activity?tab=requests&highlight=${row.id}`,
      related_match_id: row.match_id, related_request_id: row.id,
    });
  }
  for (const row of next.participationRequests) {
    if (row.status === "expired") notify(row, false);
    if (row.status !== "accepted") continue;
    const match = matches.get(row.match_id);
    if (match && contactWindow(row, match).reminder <= now) notify(row, true);
  }
  return result;
}

export function rejectParticipation(state: DemoAppState, requestId: string, hostNote?: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const request = getRequest(next, requestId);

  if (request.host_profile_id !== currentProfile.id) {
    throw new Error("모집자만 요청을 거절할 수 있습니다.");
  }

  if (!["pending", "accepted"].includes(request.status)) {
    throw new Error("거절할 수 없는 요청 상태입니다.");
  }

  const requester = getProfile(next, request.requester_profile_id);
  const match = getMatch(next, request.match_id);
  const now = new Date().toISOString();

  request.status = "rejected";
  request.accepted_contact_link = null;
  request.shared_at = null;
  request.decided_at = now;
  request.updated_at = now;
  request.host_note = hostNote?.trim() || request.host_note;

  pushNotification(next, {
    profile_id: requester.id,
    kind: "request_rejected",
    title: "참가 요청이 거절됐어요",
    body: `${currentProfile.nickname}님이 ${match.title} 요청을 거절했어요.`,
    href: `/activity?tab=requests&highlight=${request.id}&flash=rejected`,
    related_match_id: match.id,
    related_request_id: request.id,
  });

  return { state: next, request };
}

export function withdrawParticipation(state: DemoAppState, requestId: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const request = getRequest(next, requestId);

  if (request.requester_profile_id !== currentProfile.id) {
    throw new Error("요청자만 참가 요청을 취소할 수 있습니다.");
  }

  if (!["pending", "accepted"].includes(request.status)) {
    throw new Error("취소할 수 없는 요청 상태입니다.");
  }

  const now = new Date().toISOString();
  request.status = "withdrawn";
  request.decided_at = now;
  request.updated_at = now;
  request.shared_at = null;
  request.accepted_contact_link = null;
  clearRequestNotifications(next, request.id);

  return { state: next, request };
}

export function dismissParticipationRequest(state: DemoAppState, requestId: string) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const currentProfile = getCurrentProfile(next);
  const request = getRequest(next, requestId);

  if (request.requester_profile_id !== currentProfile.id) {
    throw new Error("요청자만 참여 기록을 삭제할 수 있습니다.");
  }

  if (!dismissibleParticipationStatuses.includes(request.status)) {
    throw new Error("삭제할 수 없는 참여 요청 상태입니다.");
  }

  request.requester_dismissed = true;
  next.notifications = next.notifications.filter(
    (notification) =>
      !(notification.profile_id === currentProfile.id && notification.related_request_id === requestId),
  );

  return next;
}

export function markNotificationsRead(state: DemoAppState, notificationIds?: string[]) {
  const next = cloneState(projectLifecycle(state, Date.now()));
  const now = new Date().toISOString();
  const ids = notificationIds ? new Set(notificationIds) : null;

  next.notifications = next.notifications.map((notification) => {
    if (notification.profile_id !== next.currentProfileId || notification.read_at) {
      return notification;
    }

    if (ids && !ids.has(notification.id)) {
      return notification;
    }

    return {
      ...notification,
      read_at: now,
    };
  });

  return next;
}

export function createResetState() {
  return createDemoSeed();
}
