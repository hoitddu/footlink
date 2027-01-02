import { getRegionLabel, getSkillLevelLabel, getSportLabel, REGION_OPTIONS } from "@/lib/constants";
import { hasVacancy } from "@/lib/recruitment";
import { containsContact } from "@/lib/public-text";
import type { Match } from "@/lib/types";
import { formatFee, formatTimeOnly } from "@/lib/utils";

// Whitelist only reusable fields. In particular never copy the previous contact,
// attendees, verification, free-form host note, availability or status.
export function listingTemplate(match: Match, editing = false) {
  const lines = match.venue_rules?.match(/^참가비 포함 항목 · (.*)\n구장 이용 · ([\s\S]+)$/);
  return {
    id: match.id, version: match.terms_version ?? 1,
    note: editing ? match.note : undefined,
    place: { name: match.title, address: match.address, lat: match.lat, lng: match.lng },
    sport: match.sport_type, format: match.futsal_format, positions: match.position_targets,
    start: match.start_at, duration: match.duration_minutes, slots: match.total_slots,
    positionSlots: { ...match.position_slots }, teamFee: match.team_fee ?? null,
    fee: match.fee, setting: match.setting, level: match.skill_level,
    inclusions: match.fee || match.team_fee ? lines?.[1] : undefined,
    rules: lines?.[2] ?? match.venue_rules, policy: match.cancel_policy,
  };
}
export type ListingTemplate = ReturnType<typeof listingTemplate>;
export type EditTarget = Pick<ListingTemplate, "id" | "version">;

export type PreviewFields = Pick<Match, "title" | "start_at" | "sport_type" | "region_slug" |
  "status" | "listing_type" | "setting" | "futsal_format" | "skill_level" | "fee" |
  "total_slots" | "remaining_slots" | "team_fee" | "team_remaining" | "venue_confirmed" | "on_hold">;

export function listingPreview(match: PreviewFields | null, now: number) {
  if (!match || match.on_hold || match.status !== "open" || !REGION_OPTIONS.some(r => r.slug === match.region_slug) ||
    !match.venue_confirmed || match.listing_type !== "mercenary" || !hasVacancy(match) ||
    (match.team_remaining && match.team_fee == null) ||
    (match.team_fee != null && (!Number.isInteger(match.team_fee) || match.team_fee < 0)) ||
    !(Date.parse(match.start_at) > now) || !Number.isFinite(match.fee) || match.fee < 0 ||
    !(match.total_slots >= match.remaining_slots) || !match.title?.trim() || containsContact(match.title)) {
    return { title: "풋링크 | 경기 남부 축구·풋살", description: "경기 모집 상태를 풋링크에서 확인하세요." };
  }

  const day = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short",
  }).format(Date.parse(match.start_at));
  const price = (fee: number) => fee === 0 ? "무료" : formatFee(fee);
  // The chat preview may be cached. Do not promise a live seat count.
  return {
    title: day + " " + formatTimeOnly(match.start_at) + " · " + match.title.slice(0, 52),
    description: [
      getRegionLabel(match.region_slug) + " " + getSportLabel(match.sport_type ?? "futsal"),
      match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : "",
      match.sport_type !== "soccer" && match.futsal_format?.replace("vs", "대"),
      getSkillLevelLabel(match.skill_level),
      match.total_slots > 0 && `개인 ${match.total_slots}명 모집 · 1인 ${price(match.fee)}`,
      match.team_fee != null && `상대팀 1팀 모집 · 팀당 ${price(match.team_fee)}`,
      "남은 자리는 링크에서 확인하세요.",
    ].filter(Boolean).join(" · "),
  };
}
