import { REGION_OPTIONS, SKILL_LEVELS, getRegionLabel } from "@/lib/constants";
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
  const regionSlug = REGION_OPTIONS[0].slug;
  const regionLabel = getRegionLabel(regionSlug);
  const lat = parseNumber(searchParams.lat);
  const lng = parseNumber(searchParams.lng);
  const selectedDateFrom = normalizeKstDate(searchParams.dateFrom) ?? normalizeKstDate(searchParams.date);
  const dateTo = normalizeKstDate(searchParams.dateTo);

  const context: FeedContext = {
    sport: normalizeSport(searchParams.sport),
    window: normalizeWindow(searchParams.window),
    radiusKm: parseNumber(searchParams.radiusKm),
    onlyLastSpot: parseBoolean(searchParams.onlyLastSpot),
    evening: parseBoolean(searchParams.evening),
    sort: normalizeSort(searchParams.sort),
    regionSlug,
    regionLabel,
    lat,
    lng,
    mode: (searchParams.mode as FeedContext["mode"]) ?? "solo",
    groupSize: parseNumber(searchParams.groupSize) ?? 1,
    skillLevel: SKILL_LEVELS.find(value => value === searchParams.skill),
    setting: searchParams.setting === "indoor" || searchParams.setting === "outdoor" ? searchParams.setting : undefined,
    maxFee: ([0, 10000, 15000] as const).find(value => String(value) === searchParams.maxFee),
    selectedDateFrom,
    selectedDateTo: selectedDateFrom && dateTo && dateTo >= selectedDateFrom ? dateTo : selectedDateFrom,
    selectedDateLabel: selectedDateFrom ? searchParams.dateLabel : undefined,
  };

  if (!context.regionSlug) {
    context.regionSlug = REGION_OPTIONS[0].slug;
    context.regionLabel = REGION_OPTIONS[0].label;
  }

  return context;
}

export function buildContextQuery(context: FeedContext) {
  const params = new URLSearchParams({
    sport: context.sport,
    sort: context.sort,
  });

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
