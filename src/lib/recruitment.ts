import { MATCH_POSITION_LABELS } from "@/lib/constants";
import type { Match, RequestRole, SlotRole } from "@/lib/types";

export const SLOT_ROLES: SlotRole[] = ["field", "attack", "midfielder", "defense", "goalkeeper"];

export function roleLabel(role: RequestRole) {
  if (role === "team") return "상대팀";
  if (role === "field") return "필드";
  return MATCH_POSITION_LABELS[role];
}

// A team is a second, independent reservation. It never consumes a personal slot.
export function hasVacancy(match: Pick<Match, "remaining_slots" | "team_remaining">) {
  return match.remaining_slots > 0 || match.team_remaining === true;
}

export function assignedRoles(match: Pick<Match, "position_slots">) {
  return SLOT_ROLES.filter(role => (match.position_slots?.[role] ?? 0) > 0);
}

export function roleSummary(match: Pick<Match, "position_slots" | "position_remaining">) {
  return assignedRoles(match).map(role => {
    const n = match.position_remaining?.[role] ?? 0;
    return roleLabel(role) + " " + (n ? n + "명" : "마감");
  }).join(" · ");
}

export function hasRoleSpace(match: Match, role?: RequestRole | null, count = 1) {
  if (role === "team") return count === 1 && match.team_fee != null && match.team_remaining === true;
  if (count > match.remaining_slots) return false;
  if (!role) return !assignedRoles(match).length;
  return assignedRoles(match).includes(role) && (match.position_remaining?.[role] ?? 0) >= count;
}

export function canReopen(match: Match, now: number) {
  return match.status === "matched" && !match.on_hold && hasVacancy(match) && Date.parse(match.start_at) > now;
}

export function vacancyLabel(match: Pick<Match, "remaining_slots" | "team_remaining">) {
  return [
    match.remaining_slots > 0 && match.remaining_slots + "자리 남음",
    match.team_remaining && "상대팀 1팀",
  ].filter(Boolean).join(" · ") || "마감";
}
