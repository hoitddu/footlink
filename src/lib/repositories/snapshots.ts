import { canViewSharedContact } from "@/lib/shared-contact";
import { REGION_OPTIONS, getRegionLabel } from "@/lib/constants";
import type { AppNotification, DemoAppState, Match, ParticipationRequest, Profile } from "@/lib/types";

function dedupeById<T extends { id: string }>(items: T[]) {
  return Array.from(new Map(items.map((item) => [item.id, item])).values());
}

export function getDerivedNotificationId(
  currentProfileId: string,
  request: ParticipationRequest,
) {
  if (request.host_profile_id === currentProfileId && request.status === "pending") {
    return `host-${request.id}`;
  }

  if (request.host_profile_id === currentProfileId) {
    if (request.status === "confirmed" && request.cancellation_requested_at) return `cancelreq-${request.id}`;
    if (request.status === "accepted" && request.shared_at) {
      const elapsed = Date.now() - Date.parse(request.shared_at);
      if (elapsed >= 30 * 60_000 && elapsed < 60 * 60_000) return `reminder-${request.id}`;
    }
  }
  if (request.requester_profile_id !== currentProfileId) {
    return null;
  }

  if (request.status === "withdrawn" && request.cancellation_requested_at) return `withdrawn-${request.id}`;
  if (request.status === "accepted") {
    return `accepted-${request.id}`;
  }

  if (request.status === "confirmed") {
    return `confirmed-${request.id}`;
  }

  if (request.status === "expired") {
    return `expired-${request.id}`;
  }

  if (request.status === "rejected") {
    return `rejected-${request.id}`;
  }

  return null;
}

export function createAppStateSnapshot({
  currentProfile,
  profiles,
  matches,
  requests,
  notifications = [],
}: {
  currentProfile?: Profile | null;
  profiles?: Profile[];
  matches?: Match[];
  requests?: ParticipationRequest[];
  notifications?: AppNotification[];
}): DemoAppState {
  const viewer = currentProfile?.id;
  const mergedProfiles = dedupeById([...(profiles ?? []), ...(currentProfile ? [currentProfile] : [])]);
  const visibleMatches = dedupeById(matches ?? []).map((match) => ({ ...match, contact_link: "" }));
  const byId = new Map(visibleMatches.map((match) => [match.id, match]));
  const visibleRequests = dedupeById(requests ?? []).filter((request) =>
    viewer && (request.requester_profile_id === viewer || request.host_profile_id === viewer),
  );
  const now = Date.now();

  return {
    currentProfileId: currentProfile?.id ?? "",
    // Profile settings and organizer contacts do not belong in page or activity payloads.
    profiles: mergedProfiles.map(({ id, nickname, role, age, skill_level }) => ({
      id, nickname, role, age: age === 19 ? 19 : Math.floor(age / 10) * 10, skill_level, preferred_regions: [],
    })),
    matches: visibleMatches,
    participationRequests: visibleRequests.map((request) => ({
      ...request,
      accepted_contact_link: null,
      contact_released: request.contact_released === true &&
        canViewSharedContact(viewer, request, byId.get(request.match_id), now),
    })),
    notifications: notifications.filter((notification) => notification.profile_id === viewer),
    regions: REGION_OPTIONS,
  };
}

export function deriveNotificationsFromRequests(
  currentProfileId: string,
  matches: Match[],
  requests: ParticipationRequest[],
  profiles: Profile[],
) {
  const matchMap = new Map(matches.map((match) => [match.id, match]));
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  const notifications: AppNotification[] = [];

  requests.forEach((request) => {
    const match = matchMap.get(request.match_id);

    if (!match) {
      return;
    }

    if (request.host_profile_id === currentProfileId && request.status === "pending") {
      const requester = profileMap.get(request.requester_profile_id);
      notifications.push({
        id: getDerivedNotificationId(currentProfileId, request) ?? request.id,
        profile_id: currentProfileId,
        kind: "host_request_received",
        title: "새 참가 요청이 도착했어요",
        body: `${requester?.nickname ?? "참가자"}님이 ${match.title}에 참가를 요청했어요.`,
        href: `/activity?tab=listings&highlight=${match.id}`,
        created_at: request.created_at,
        related_match_id: match.id,
        related_request_id: request.id,
      });
    }

    const id = getDerivedNotificationId(currentProfileId, request);
    if (id && /^(cancelreq|withdrawn|reminder)-/.test(id)) {
      const approved = id.startsWith("withdrawn-");
      const reminder = id.startsWith("reminder-");
      notifications.push({
        id, profile_id: currentProfileId,
        kind: approved ? "cancellation_approved" : reminder ? "contact_reminder" : "cancellation_requested",
        title: approved ? "참가 취소가 승인됐어요" : reminder ? "확정 대기 중인 신청이 있어요" : "참가 취소 요청이 있어요",
        body: reminder ? `${match.title} 검토를 시작한 지 30분이 지났어요. 확정 여부를 확인해 주세요.` : match.title,
        href: approved ? `/activity?tab=requests&highlight=${request.id}`
          : !reminder && Date.parse(match.start_at) <= Date.now() ? "/attendance"
          : `/activity?tab=listings&highlight=${match.id}`,
        related_match_id: match.id, related_request_id: request.id,
        created_at: reminder ? new Date(Date.parse(request.shared_at!) + 30 * 60_000).toISOString()
          : (approved ? request.decided_at : request.cancellation_requested_at) ?? request.created_at,
      });
      return;
    }
    if (request.requester_profile_id !== currentProfileId) {
      return;
    }

    if (request.status === "accepted") {
      const host = profileMap.get(request.host_profile_id);
      notifications.push({
        id: getDerivedNotificationId(currentProfileId, request) ?? request.id,
        profile_id: currentProfileId,
        kind: "request_accepted",
        title: "참가 요청을 검토하고 있어요",
        body: `${host?.nickname ?? getRegionLabel(match.region_slug)}님이 ${match.title} 검토를 시작했어요.`,
        href: `/activity?tab=requests&highlight=${request.id}&flash=accepted`,
        created_at: request.decided_at ?? request.created_at,
        related_match_id: match.id,
        related_request_id: request.id,
      });
    }

    if (request.status === "confirmed") {
      notifications.push({
        id: getDerivedNotificationId(currentProfileId, request) ?? request.id,
        profile_id: currentProfileId,
        kind: "request_confirmed",
        title: "참가가 최종 확정됐어요",
        body: match.on_hold ? `${match.title} 운영 확인 중이에요. 재개 전에는 방문하지 마세요.` :
          `${match.title} 참가가 확정됐어요.${match.status === "matched" ? " 모집은 마감됐고 경기는 예정대로 진행돼요." : ""}`,
        href: `/activity?tab=requests&highlight=${request.id}&flash=confirmed`,
        created_at: request.decided_at ?? request.created_at,
        related_match_id: match.id,
        related_request_id: request.id,
      });
    }

    if (request.status === "expired") {
      notifications.push({
        id: getDerivedNotificationId(currentProfileId, request) ?? request.id,
        profile_id: currentProfileId,
        kind: "request_expired",
        title: "참가 신청이 종료됐어요",
        body: match.status === "cancelled" ? `${match.title} 경기가 취소됐어요. 방문하지 마세요. 선납한 참가비는 모집자에게 환불을 요청하세요.` : `${match.title} 신청이 만료됐어요.`,
        href: `/activity?tab=requests&highlight=${request.id}`,
        created_at: request.decided_at ?? request.updated_at ?? request.created_at,
        related_match_id: match.id,
        related_request_id: request.id,
      });
    }

    if (request.status === "rejected") {
      const host = profileMap.get(request.host_profile_id);
      notifications.push({
        id: getDerivedNotificationId(currentProfileId, request) ?? request.id,
        profile_id: currentProfileId,
        kind: "request_rejected",
        title: "참가 요청이 거절됐어요",
        body: `${host?.nickname ?? getRegionLabel(match.region_slug)}님이 ${match.title} 요청을 거절했어요.`,
        href: `/activity?tab=requests&highlight=${request.id}&flash=rejected`,
        created_at: request.decided_at ?? request.created_at,
        related_match_id: match.id,
        related_request_id: request.id,
      });
    }
  });

  return notifications.sort((left, right) => right.created_at.localeCompare(left.created_at));
}
