import type { SignupWindow } from "@/lib/open-signup";
import { getSkillLevelLabel } from "@/lib/constants";
import { KST_DAY_MS, kstStartOfDay } from "@/lib/kst";
import { containsContact } from "@/lib/public-text";
import type { Match } from "@/lib/types";
import { formatFee, formatTimeOnly } from "@/lib/utils";

export type TicketMatch = Pick<Match, "id" | "title" | "sport_type" | "setting" | "futsal_format" |
  "skill_level" | "start_at" | "remaining_slots" | "fee">;

export type EntryTicket = {
  access: "member" | "guest" | "suspended";
  match: TicketMatch | null;
  invitesOpen?: boolean;
  signup?: SignupWindow;
  asOf: number;
};

// The feed already enforces visibility and blocks. Never serialize the full rows
// (including the host, coordinates and address) to the landing page.
export function nextTicket(matches: readonly Match[], now: number): TicketMatch | null {
  const end = kstStartOfDay(now) + 7 * KST_DAY_MS;
  let first: Match | null = null;
  let time = end;
  for (const m of matches) {
    const at = Date.parse(m.start_at);
    if (!(at > now && at < end) || m.status !== "open" || m.region_slug !== "suwon" ||
        m.listing_type !== "mercenary" || !(m.remaining_slots > 0) ||
        at > time || (at === time && first && m.id >= first.id)) continue;
    time = at;
    first = m;
  }
  if (!first) return null;
  const { id, title, sport_type, setting, futsal_format, skill_level, start_at, remaining_slots, fee } = first;
  if (!id || !title?.trim() || containsContact(title) || !Number.isFinite(fee) || fee < 0) {
    throw new Error("INVALID_TICKET");
  }
  return { id, title, sport_type, setting, futsal_format, skill_level, start_at, remaining_slots, fee };
}

const koreanDay = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short" });
export function kickoffLabel(start: string, now: number) {
  const at = Date.parse(start);
  const days = (kstStartOfDay(at) - kstStartOfDay(now)) / KST_DAY_MS;
  const day = days === 0 ? "오늘" : days === 1 ? "내일" : koreanDay.format(at);
  return day + " " + formatTimeOnly(start);
}

export function matchSummary(match: Pick<TicketMatch, "setting" | "sport_type" | "futsal_format" | "skill_level" | "fee">) {
  return [
    match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : "",
    match.sport_type !== "soccer" && match.futsal_format?.replace("vs", "대"),
    getSkillLevelLabel(match.skill_level),
    match.fee === 0 ? "무료" : "1인 " + formatFee(match.fee),
  ].filter(Boolean).join(" · ");
}
