import type { Match, ParticipationRequest } from "@/lib/types";

export function canViewSharedContact(
  viewer: string | undefined,
  request: ParticipationRequest,
  match: Match | null | undefined,
  now: number,
) {
  return Boolean(
    viewer && viewer === request.requester_profile_id &&
    (request.status === "accepted" || request.status === "confirmed") &&
    match && match.id === request.match_id && match.creator_profile_id === request.host_profile_id &&
    (match.status === "open" || match.status === "matched") &&
    Date.parse(match.start_at) > now,
  );
}
