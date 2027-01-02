import { getRegionLabel, getSkillLevelLabel, getSportLabel } from "@/lib/constants";
import { containsContact } from "@/lib/public-text";
import { hasVacancy, roleLabel, roleSummary } from "@/lib/recruitment";
import type { Match } from "@/lib/types";
import { formatFee, formatTimeRange } from "@/lib/utils";

const day = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short",
});
const cost = (fee: number) => fee === 0 ? "무료" : formatFee(fee);

export function publicMatchUrl(origin: string, id: string) {
  const url = new URL("/match/" + encodeURIComponent(id), origin);
  if (process.env.NEXT_PUBLIC_FOOTLINK_AGGREGATES === "true") url.searchParams.set("via", "share");
  return url.href;
}

// Construct from a public allowlist. Never copy arbitrary notes, invitation parameters,
// profiles, contact links or the current page's URL into another chat.
export function recruitmentCopy(match: Pick<Match,
  "id" | "title" | "region_slug" | "sport_type" | "futsal_format" | "skill_level" | "start_at" |
  "duration_minutes" | "fee" | "team_fee" | "team_remaining" | "position_slots" |
  "position_targets" | "position_remaining" | "remaining_slots" | "on_hold" | "status">, origin: string, now = Date.now()) {
  if (match.status !== "open" || match.on_hold || !hasVacancy(match) || !(Date.parse(match.start_at) > now)) return "";
  const sport = getSportLabel(match.sport_type ?? "futsal");
  const kind = [match.remaining_slots > 0 && "용병", match.team_remaining && "상대팀"].filter(Boolean).join("·");
  const position = roleSummary(match) || match.position_targets.map(roleLabel).join(" · ");
  return [
    "[" + getRegionLabel(match.region_slug) + " " + sport + "] " + kind + " 모집",
    day.format(new Date(match.start_at)) + " " + formatTimeRange(match.start_at, match.duration_minutes),
    !containsContact(match.title) && match.title.replace(/\s+/g, " ").trim(),
    [match.futsal_format, getSkillLevelLabel(match.skill_level)].filter(Boolean).join(" · "),
    match.remaining_slots > 0 && "개인 " + match.remaining_slots + "명 · 1인 " + cost(match.fee),
    match.remaining_slots > 0 && position,
    match.team_remaining && match.team_fee != null && "상대팀 1팀 · 팀당 " + cost(match.team_fee),
    "최신 잔여 자리 확인 및 신청 ↓",
    publicMatchUrl(origin, match.id),
  ].filter(Boolean).join("\n");
}
