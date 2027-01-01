import type { DemoAppState, Match, ParticipationRequest } from "@/lib/types";

export function contactWindow(request: ParticipationRequest, match: Match) {
  const start = Date.parse(match.start_at);
  const shared = Date.parse(request.shared_at ?? request.decided_at ?? request.created_at);
  const usable = Number.isFinite(start) && Number.isFinite(shared);
  return {
    reminder: usable ? shared + 30 * 60_000 : Infinity,
    deadline: usable ? Math.min(start, shared + 60 * 60_000) : 0,
  };
}

export function nextLifecycleChange(state: DemoAppState, now: number) {
  const matches = new Map(state.matches.map((match) => [match.id, match]));
  let next = Infinity;
  for (const match of matches.values()) {
    const start = Date.parse(match.start_at);
    if (start > now) next = Math.min(next, start);
  }
  for (const request of state.participationRequests) {
    const match = matches.get(request.match_id);
    if (request.status !== "accepted" || !match) continue;
    const { reminder, deadline } = contactWindow(request, match);
    if (reminder > now && reminder < deadline) next = Math.min(next, reminder);
    if (deadline > now) next = Math.min(next, deadline);
  }
  return next;
}

// A notification about a closed application must still open its reason after kickoff.
export function participationHistory(state: DemoAppState, now: number) {
  const starts = new Map(state.matches.map((match) => [match.id, Date.parse(match.start_at)]));
  return state.participationRequests.filter((row) => {
    if (row.requester_profile_id !== state.currentProfileId || row.requester_dismissed) return false;
    const start = starts.get(row.match_id);
    const unresolved = row.status === "confirmed" && Boolean(row.cancellation_requested_at);
    return start !== undefined && (start > now || unresolved || ["expired", "withdrawn", "rejected"].includes(row.status));
  }).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

// A stale snapshot must lose contact actions on time even while offline.
export function projectLifecycle(state: DemoAppState, now: number): DemoAppState {
  let changed = false;
  const byId = new Map(state.matches.map((match) => [match.id, match]));
  const participationRequests = state.participationRequests.map((request) => {
    const match = byId.get(request.match_id);
    if (!match) return request;
    const started = Date.parse(match.start_at) <= now;
    if ((request.status === "pending" && started) ||
        (request.status === "accepted" && contactWindow(request, match).deadline <= now)) {
      changed = true;
      return {
        ...request, status: "expired" as const, shared_at: null, accepted_contact_link: null, contact_released: false,
        host_note: started ? "경기가 시작되어 신청이 종료됐어요." : "검토 시작 후 60분 안에 자리가 확정되지 않아 신청이 종료됐어요.",
        decided_at: new Date(now).toISOString(),
      };
    }
    if ((request.status !== "confirmed" || match.on_hold) && (request.contact_released || request.accepted_contact_link)) {
      changed = true;
      return { ...request, contact_released: false, accepted_contact_link: null };
    }
    if (started && (request.contact_released || request.accepted_contact_link || request.shared_at)) {
      changed = true;
      return { ...request, accepted_contact_link: null, contact_released: false, shared_at: null };
    }
    return request;
  });
  const matches = state.matches.map((match) => {
    if ((match.status === "open" || match.status === "matched") && Date.parse(match.start_at) <= now) {
      changed = true;
      return { ...match, status: "closed" as const };
    }
    return match;
  });
  return changed ? { ...state, matches, participationRequests } : state;
}
