import type { FeedSportFilter, FeedTimeWindow, MatchPosition, RegionOption, SkillLevel, SportType } from "@/lib/types";

export const AGE_BANDS = [
  { value: 19, label: "만 19세" },
  { value: 20, label: "20대" },
  { value: 30, label: "30대" },
  { value: 40, label: "40대" },
  { value: 50, label: "50대+" },
] as const;

export const REGION_OPTIONS: RegionOption[] = [
  { slug: "suwon", label: "수원", area: "gyeonggi", lat: 37.2636, lng: 127.0286 },
  { slug: "hwaseong", label: "화성(동탄)", area: "gyeonggi", lat: 37.1995, lng: 126.8315 },
  { slug: "osan", label: "오산", area: "gyeonggi", lat: 37.1498, lng: 127.0772 },
  { slug: "pyeongtaek", label: "평택", area: "gyeonggi", lat: 36.9921, lng: 127.1127 },
  { slug: "anyang", label: "안양", area: "gyeonggi", lat: 37.3943, lng: 126.9568 },
  { slug: "yongin", label: "용인", area: "gyeonggi", lat: 37.2411, lng: 127.1776 },
  { slug: "ansan", label: "안산", area: "gyeonggi", lat: 37.3219, lng: 126.8309 },
];

export const SPORT_OPTIONS: Array<{ value: SportType; label: string }> = [
  { value: "futsal", label: "풋살" },
  { value: "soccer", label: "축구" },
];

export const FEED_SPORT_OPTIONS: Array<{ value: FeedSportFilter; label: string }> = [
  { value: "all", label: "전체" },
  { value: "futsal", label: "풋살" },
  { value: "soccer", label: "축구" },
];

export const SPORT_LABELS: Record<SportType, string> = {
  futsal: "풋살",
  soccer: "축구",
};

export const MATCH_POSITION_OPTIONS: Array<{ value: MatchPosition; label: string }> = [
  { value: "attack", label: "공격" },
  { value: "midfielder", label: "미드필더" },
  { value: "defense", label: "수비" },
  { value: "goalkeeper", label: "골키퍼" },
];

export const MATCH_POSITION_LABELS: Record<MatchPosition, string> = {
  attack: "공격",
  midfielder: "미드필더",
  defense: "수비",
  goalkeeper: "골키퍼",
};

export function getMatchPositionOptions(sport: SportType) {
  if (sport === "futsal") {
    return MATCH_POSITION_OPTIONS.filter((option) => option.value === "goalkeeper");
  }

  return MATCH_POSITION_OPTIONS;
}

export const TIME_WINDOW_OPTIONS: Array<{ value: FeedTimeWindow; label: string }> = [
  { value: "all", label: "전체" },
  { value: "now", label: "지금" },
  { value: "today", label: "오늘" },
  { value: "tomorrow", label: "내일" },
  { value: "weekend", label: "주말" },
];

export const TIME_WINDOW_LABELS: Record<FeedTimeWindow, string> = {
  all: "전체",
  now: "지금",
  today: "오늘",
  tomorrow: "내일",
  weekend: "주말",
};

export const RADIUS_OPTIONS = [
  { value: 3, label: "3km" },
  { value: 5, label: "5km" },
  { value: 999, label: "전체 지역" },
] as const;

export const SKILL_LEVELS: SkillLevel[] = ["beginner", "low", "mid", "high"];

export const SKILL_LEVEL_LABELS: Record<SkillLevel, string> = {
  beginner: "입문",
  low: "초급",
  mid: "중급",
  high: "상급",
};

export function getSportLabel(sport: SportType) {
  return SPORT_LABELS[sport];
}

export function getTimeWindowLabel(window: FeedTimeWindow) {
  return TIME_WINDOW_LABELS[window];
}

export function getSkillLevelLabel(level: SkillLevel) {
  return SKILL_LEVEL_LABELS[level];
}

export function getMatchPositionLabel(position: MatchPosition) {
  return MATCH_POSITION_LABELS[position];
}

export function getAgeBandLabel(age: number) {
  if (age === 19) return "만 19세";
  if (age >= 50) return "50대+";
  if (age >= 40) return "40대";
  if (age >= 30) return "30대";
  if (age >= 20) return "20대";
  return "10대";
}

export function getRegionLabel(regionSlug: string) {
  return REGION_OPTIONS.find((region) => region.slug === regionSlug)?.label ?? "수원";
}
