import { hasVacancy } from "@/lib/recruitment";
import { REGION_OPTIONS, getSkillLevelLabel } from "@/lib/constants";
import { KST_DAY_MS, kstStartOfDay } from "@/lib/kst";
import { containsContact } from "@/lib/public-text";
import type { Match } from "@/lib/types";
import { formatFee, formatTimeOnly } from "@/lib/utils";

export type TicketMatch = Pick<Match, "id" | "title" | "sport_type" | "setting" | "futsal_format" |
  "skill_level" | "start_at" | "remaining_slots" | "fee" | "team_fee" | "team_remaining">;

export type EntryTicket = {
  access: "member" | "guest" | "suspended";
  match: TicketMatch | null;
  invitesOpen?: boolean;
  counts?: ReturnType<typeof ticketCounts>;
  hasMore?: boolean;
  asOf: number;
};

function eligible(match: Match, now: number, end: number) {
  const at = Date.parse(match.start_at);
  return at > now && at < end && match.status === "open" && !match.on_hold &&
    REGION_OPTIONS.some(region => region.slug === match.region_slug) &&
    match.listing_type === "mercenary" && hasVacancy(match);
}

// Project the same already-visible feed page for local date, sport and area filters.
// Deliberately omit even the venue name and ID from these counts.
export function ticketCounts(matches: readonly Match[], now: number) {
  const end = kstStartOfDay(now) + 7 * KST_DAY_MS;
  return matches.filter(match => match.mode === "solo" && eligible(match, now, end)).map(match => ({
    region_slug: match.region_slug,
    start_at: match.start_at,
    sport_type: match.sport_type ?? "futsal",
    remaining_slots: match.remaining_slots,
    team_remaining: match.team_remaining === true,
  }));
}

// The feed already enforces visibility and blocks. Never serialize the full rows
// (including the host, coordinates and address) to the landing page.
export function nextTicket(matches: readonly Match[], now: number): TicketMatch | null {
  const end = kstStartOfDay(now) + 7 * KST_DAY_MS;
  let first: Match | null = null;
  let time = end;
  for (const m of matches) {
    const at = Date.parse(m.start_at);
    if (!eligible(m, now, end) || at > time || (at === time && first && m.id >= first.id)) continue;
    time = at;
    first = m;
  }
  if (!first) return null;
  const { id, title, sport_type, setting, futsal_format, skill_level, start_at, remaining_slots, fee } = first;
  if (!id || !title?.trim() || containsContact(title) || !Number.isFinite(fee) || fee < 0 ||
      (first.team_remaining && (first.team_fee == null || !Number.isFinite(first.team_fee) || first.team_fee < 0))) {
    throw new Error("INVALID_TICKET");
  }
  return { id, title, sport_type, setting, futsal_format, skill_level, start_at, remaining_slots, fee,
    ...(first.team_remaining ? { team_fee: first.team_fee, team_remaining: true } : {}) };
}

const koreanDay = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short" });
export function kickoffLabel(start: string, now: number) {
  const at = Date.parse(start);
  const days = (kstStartOfDay(at) - kstStartOfDay(now)) / KST_DAY_MS;
  const day = days === 0 ? "오늘" : days === 1 ? "내일" : koreanDay.format(at);
  return day + " " + formatTimeOnly(start);
}

export function matchSummary(match: Pick<TicketMatch, "setting" | "sport_type" | "futsal_format" | "skill_level" | "fee" | "team_fee" | "team_remaining" | "remaining_slots">) {
  return [
    match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : "",
    match.sport_type !== "soccer" && match.futsal_format?.replace("vs", "대"),
    getSkillLevelLabel(match.skill_level),
    match.remaining_slots > 0 && (match.fee === 0 ? "무료" : "1인 " + formatFee(match.fee)),
    match.team_remaining && match.team_fee != null && ("팀당 " + (match.team_fee ? formatFee(match.team_fee) : "무료")),
  ].filter(Boolean).join(" · ");
}
