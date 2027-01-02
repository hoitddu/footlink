import { REGION_OPTIONS, SKILL_LEVELS } from "@/lib/constants";
import { SLOT_ROLES } from "@/lib/recruitment";
import { normalizeKstDate } from "@/lib/kst";
import type { FeedContext, FeedSort, FeedSportFilter, FeedTimeWindow } from "@/lib/types";

function parseNumber(value?: string) {
  if (!value) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseBoolean(value?: string) {
  return value === "1" || value === "true";
}

function normalizeWindow(value?: string): FeedTimeWindow {
  if (value === "all" || value === "now" || value === "today" || value === "tomorrow" || value === "weekend") {
    return value;
  }

  return "all";
}

function normalizeSport(value?: string): FeedSportFilter {
  if (value === "all" || value === "soccer" || value === "futsal") {
    return value;
  }

  return "all";
}

function normalizeSort(value?: string): FeedSort {
  if (
    value === "recommended" ||
    value === "time" ||
    value === "distance" ||
    value === "fee" ||
    value === "closing"
  ) {
    return value;
  }

  if (value === "urgent") {
    return "recommended";
  }

  return "recommended";
}

export function parseFeedContext(searchParams: Record<string, string | undefined>) {
  const region = REGION_OPTIONS.find(option => option.slug === searchParams.region);
  const mode = searchParams.mode === "solo" || searchParams.mode === "team" ? searchParams.mode : undefined;
  const team = mode === "team";
  // A two-seat search is never a group application or a team booking.
  const groupSize = !team && searchParams.groupSize === "2" ? 2 : 1;
  const lat = parseNumber(searchParams.lat);
  const lng = parseNumber(searchParams.lng);
  const selectedDateFrom = normalizeKstDate(searchParams.dateFrom) ?? normalizeKstDate(searchParams.date);
  const dateTo = normalizeKstDate(searchParams.dateTo);

  const context: FeedContext = {
    sport: normalizeSport(searchParams.sport),
    window: normalizeWindow(searchParams.window),
    radiusKm: parseNumber(searchParams.radiusKm),
    onlyLastSpot: !team && groupSize === 1 && parseBoolean(searchParams.onlyLastSpot),
    evening: parseBoolean(searchParams.evening),
    sort: normalizeSort(searchParams.sort),
    regionSlug: region?.slug,
    regionLabel: region?.label ?? "전체 지역",
    lat,
    lng,
    mode,
    groupSize,
    position: team ? undefined : SLOT_ROLES.find(role => role === searchParams.position),
    skillLevel: SKILL_LEVELS.find(value => value === searchParams.skill),
    setting: searchParams.setting === "indoor" || searchParams.setting === "outdoor" ? searchParams.setting : undefined,
    maxFee: team ? undefined : ([0, 10000, 15000] as const).find(value => String(value) === searchParams.maxFee),
    selectedDateFrom,
    selectedDateTo: selectedDateFrom && dateTo && dateTo >= selectedDateFrom ? dateTo : selectedDateFrom,
    selectedDateLabel: selectedDateFrom ? searchParams.dateLabel : undefined,
  };

  return context;
}

export function buildContextQuery(context: FeedContext) {
  const params = new URLSearchParams({
    sport: context.sport,
    sort: context.sort,
  });

  if (context.mode === "solo" || context.mode === "team") params.set("mode", context.mode);
  if (context.groupSize === 2) params.set("groupSize", "2");
  if (context.position) params.set("position", context.position);
  if (context.window !== "all") params.set("window", context.window);
  if (context.skillLevel) params.set("skill", context.skillLevel);
  if (context.maxFee !== undefined) params.set("maxFee", String(context.maxFee));
  if (context.setting) params.set("setting", context.setting);
  if (context.onlyLastSpot) params.set("onlyLastSpot", "1");
  if (context.evening) params.set("evening", "1");

  if (context.regionSlug) {
    params.set("region", context.regionSlug);
  }

  if (context.selectedDateFrom) {
    params.set("date", context.selectedDateFrom);
  }

  if (typeof context.lat === "number" && typeof context.lng === "number") {
    params.set("lat", context.lat.toFixed(6));
    params.set("lng", context.lng.toFixed(6));
  }

  return params.toString();
}
