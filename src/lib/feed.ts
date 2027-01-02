import { getRegionLabel, REGION_OPTIONS } from "@/lib/constants";
import { KST_DAY_MS, kstDateId, kstStartOfDay, kstWeekday, normalizeKstDate } from "@/lib/kst";
import { assignedRoles, hasRoleSpace, hasVacancy } from "@/lib/recruitment";
import type { FeedContext, FeedDataSource, FeedPreset, Match, MatchWithMeta } from "@/lib/types";
import {
  formatRelativeStart,
  formatStartAt,
  formatTimeOnly,
  getShortestTravelEstimate,
  haversineDistance,
} from "@/lib/utils";

function getReferenceCoords(source: FeedDataSource, context: FeedContext) {
  if (typeof context.lat === "number" && typeof context.lng === "number") {
    return { lat: context.lat, lng: context.lng };
  }

  const fallback = source.regions.find((region) => region.slug === context.regionSlug) ??
    REGION_OPTIONS.find(region => region.slug === context.regionSlug) ?? REGION_OPTIONS[0];
  return { lat: fallback.lat, lng: fallback.lng };
}

function getDateBounds(context: FeedContext, referenceNow: number) {
  const date = normalizeKstDate(context.selectedDateFrom);
  if (date) {
    const start = Date.parse(`${date}T00:00:00+09:00`);
    return { start, endExclusive: start + KST_DAY_MS };
  }

  const today = kstStartOfDay(referenceNow);

  if (context.window === "now") {
    return { start: referenceNow, endExclusive: referenceNow + 4 * 60 * 60 * 1000 + 1 };
  }

  if (context.window === "today") {
    return { start: today, endExclusive: today + KST_DAY_MS };
  }

  if (context.window === "tomorrow") {
    return { start: today + KST_DAY_MS, endExclusive: today + 2 * KST_DAY_MS };
  }

  if (context.window === "weekend") {
    const day = kstWeekday(referenceNow);
    const saturday = today + (day === 0 ? -1 : 6 - day) * KST_DAY_MS;
    return { start: saturday, endExclusive: saturday + 2 * KST_DAY_MS };
  }

  return { start: today, endExclusive: today + 7 * KST_DAY_MS };
}

// Recommendations raise relevant games without removing the rest of the seven-day feed.
// Calendar arithmetic is KST even when the server or phone is in another time zone.
export function getTimeRecommendation(now: number) {
  const today = kstStartOfDay(now);
  const weekday = kstWeekday(now);
  const hour = 3_600_000;
  if ((weekday === 5 || weekday === 6) && now >= today + 18 * hour) {
    const tomorrow = today + KST_DAY_MS;
    return { label: "내일 오전", start: tomorrow + 6 * hour, end: tomorrow + 12 * hour };
  }
  if (weekday >= 1 && weekday <= 5) {
    return { label: "오늘 저녁", start: today + 18 * hour, end: today + KST_DAY_MS };
  }
  return undefined;
}

export function inRecommendedTime(startAt: string, window: ReturnType<typeof getTimeRecommendation>) {
  const start = Date.parse(startAt);
  return Boolean(window && start >= window.start && start < window.end);
}

function isMatchVisible(
  match: Match,
  context: FeedContext,
  referenceNow: number,
  bounds: ReturnType<typeof getDateBounds>,
) {
  if (match.status !== "open" || match.on_hold || !hasVacancy(match)) {
    return false;
  }

  if (match.listing_type !== "mercenary" || match.mode !== "solo" ||
      !REGION_OPTIONS.some(region => region.slug === match.region_slug) ||
      (match.remaining_slots === 0 && !hasRoleSpace(match, "team"))) {
    return false;
  }

  if (context.sport !== "all" && (match.sport_type ?? "futsal") !== context.sport) {
    return false;
  }

  if (context.regionSlug && context.regionSlug !== match.region_slug) return false;
  if (context.skillLevel && match.skill_level !== context.skillLevel) return false;
  if (context.setting && match.setting !== context.setting) return false;
  if (context.mode === "team") {
    if (!hasRoleSpace(match, "team")) return false;
  } else {
    const playersOnly = context.mode === "solo" || context.groupSize === 2 || context.position ||
      context.onlyLastSpot || context.maxFee !== undefined;
    if (playersOnly && match.remaining_slots < (context.groupSize === 2 ? 2 : 1)) return false;
    if (context.onlyLastSpot && match.remaining_slots !== 1) return false;
    if (context.maxFee !== undefined && match.fee > context.maxFee) return false;
    if (context.position) {
      // Legacy listings have target labels, but no per-position seat counts.
      const matchesRole = assignedRoles(match).length
        ? hasRoleSpace(match, context.position)
        : match.position_targets.some(role => role === context.position);
      if (!matchesRole) return false;
    }
  }

  const startAt = Date.parse(match.start_at);
  if (!Number.isFinite(startAt) || startAt >= kstStartOfDay(referenceNow) + 7 * KST_DAY_MS) return false;
  if (context.evening && startAt - kstStartOfDay(startAt) < 18 * 3_600_000) return false;
  return startAt > referenceNow && startAt >= bounds.start && startAt < bounds.endExclusive;
}

function getStatusMeta(match: Match, minutesUntilStart: number, referenceNow: number) {
  if (match.status !== "open" || match.on_hold || !hasVacancy(match)) {
    return { label: "마감", tone: "calm" as const, urgencyLevel: "closed" as const };
  }

  if (match.remaining_slots === 0 && match.team_remaining) {
    return {
      label: "상대팀 모집",
      tone: "team" as const,
      urgencyLevel: minutesUntilStart <= 120 ? "starting_soon" as const :
        kstDateId(Date.parse(match.start_at)) === kstDateId(referenceNow) ? "today" as const : "weekend" as const,
    };
  }

  if (match.remaining_slots === 1) {
    return {
      label: "1자리 남음",
      tone: "urgent" as const,
      urgencyLevel: "last_spot" as const,
    };
  }

  if (minutesUntilStart <= 120) {
    return {
      label: formatRelativeStart(minutesUntilStart),
      tone: minutesUntilStart <= 60 ? "urgent" as const : "soon" as const,
      urgencyLevel: "starting_soon" as const,
    };
  }

  if (kstDateId(Date.parse(match.start_at)) === kstDateId(referenceNow)) {
    return {
      label: `오늘 ${formatTimeOnly(match.start_at)}`,
      tone: "soon" as const,
      urgencyLevel: "today" as const,
    };
  }

  return {
    label: formatStartAt(match.start_at),
    tone: "calm" as const,
    urgencyLevel: "weekend" as const,
  };
}

function getTimePriorityScore(minutesUntilStart: number) {
  if (minutesUntilStart <= 120) {
    return 100;
  }

  if (minutesUntilStart <= 360) {
    return 80;
  }

  if (minutesUntilStart <= 720) {
    return 60;
  }

  if (minutesUntilStart <= 1440) {
    return 35;
  }

  if (minutesUntilStart <= 2880) {
    return 20;
  }

  return 10;
}

function getClosingPriorityScore(remainingSlots: number) {
  if (remainingSlots <= 1) {
    return 100;
  }

  if (remainingSlots === 2) {
    return 75;
  }

  if (remainingSlots === 3) {
    return 50;
  }

  if (remainingSlots === 4) {
    return 30;
  }

  return 15;
}

function getTravelPriorityScore(travelMinutes: number) {
  if (travelMinutes <= 15) {
    return 100;
  }

  if (travelMinutes <= 30) {
    return 75;
  }

  if (travelMinutes <= 45) {
    return 45;
  }

  if (travelMinutes <= 60) {
    return 20;
  }

  return 0;
}

function getFeePriorityScore(fee: number, minFee: number, maxFee: number) {
  if (minFee === maxFee) {
    return 70;
  }

  const normalized = (fee - minFee) / (maxFee - minFee);
  return Math.round(100 - normalized * 100);
}

// Fees are comparable only within the same unit (one person or one visiting team).
function teamRate(match: Match, teamSearch: boolean) {
  return teamSearch || match.remaining_slots === 0;
}

function getRecommendedScore(
  match: Match,
  travelMinutes: number | undefined,
  minutesUntilStart: number,
  minFee: number,
  maxFee: number,
  contactAvailable: boolean,
  recommendation: ReturnType<typeof getTimeRecommendation>,
  teamSearch = false,
) {
  const timeScore = getTimePriorityScore(minutesUntilStart);
  const team = teamRate(match, teamSearch);
  const closingScore = getClosingPriorityScore(team ? 1 : match.remaining_slots);
  const travelScore = travelMinutes !== undefined && hasVenueCoordinates(match) ? getTravelPriorityScore(travelMinutes) : 0;
  const feeScore = getFeePriorityScore(team ? (match.team_fee ?? 0) : match.fee, minFee, maxFee);

  let bonus = inRecommendedTime(match.start_at, recommendation) ? 28 : 0;

  if ((team || match.remaining_slots === 1) && minutesUntilStart <= 180) {
    bonus += 12;
  }

  if (contactAvailable) {
    bonus += 4;
  }

  if (travelMinutes !== undefined && hasVenueCoordinates(match) && travelMinutes >= 50) {
    bonus -= 6;
  }

  return Math.round(timeScore * 0.4 + closingScore * 0.3 + travelScore * 0.2 + feeScore * 0.1 + bonus);
}

// A manual address uses the regional fallback, not a measured venue location.
export function hasVenueCoordinates(match: Match) {
  return Number.isFinite(match.lat) && Number.isFinite(match.lng) && match.lat > 0 && match.lng > 0 &&
    !REGION_OPTIONS.some((region) => region.lat === match.lat && region.lng === match.lng);
}

function compareDistance(left: MatchWithMeta, right: MatchWithMeta) {
  const known = Number(hasVenueCoordinates(right)) - Number(hasVenueCoordinates(left));
  return known || (hasVenueCoordinates(left) ? left.distanceKm - right.distanceKm : 0);
}

function sortMatches(matchesWithMeta: MatchWithMeta[], preset: FeedPreset, teamSearch: boolean) {
  const items = [...matchesWithMeta];
  const bySlots = (left: MatchWithMeta, right: MatchWithMeta) =>
    teamSearch ? 0 : Math.max(1, left.remaining_slots) - Math.max(1, right.remaining_slots);

  if (preset === "recommended") {
    return items.sort((left, right) => {
      if (right.recommendedScore !== left.recommendedScore) {
        return right.recommendedScore - left.recommendedScore;
      }

      if (left.minutesUntilStart !== right.minutesUntilStart) {
        return left.minutesUntilStart - right.minutesUntilStart;
      }

      return bySlots(left, right) || compareDistance(left, right);
    });
  }

  if (preset === "distance") {
    return items.sort((left, right) => {
      const byDistance = compareDistance(left, right);
      if (byDistance) return byDistance;

      if (left.minutesUntilStart !== right.minutesUntilStart) {
        return left.minutesUntilStart - right.minutesUntilStart;
      }

      return bySlots(left, right);
    });
  }

  if (preset === "fee") {
    return items.sort((left, right) => {
      const team = teamRate(left, teamSearch);
      const byUnit = Number(team) - Number(teamRate(right, teamSearch));
      if (byUnit) return byUnit;
      const byFee = team ? (left.team_fee ?? 0) - (right.team_fee ?? 0) : left.fee - right.fee;
      if (byFee) return byFee;

      if (left.minutesUntilStart !== right.minutesUntilStart) {
        return left.minutesUntilStart - right.minutesUntilStart;
      }

      return compareDistance(left, right);
    });
  }

  if (preset === "closing") {
    return items.sort((left, right) => {
      const slots = bySlots(left, right);
      if (slots) return slots;

      if (left.minutesUntilStart !== right.minutesUntilStart) {
        return left.minutesUntilStart - right.minutesUntilStart;
      }

      return compareDistance(left, right);
    });
  }

  return items.sort((left, right) => {
    if (left.minutesUntilStart !== right.minutesUntilStart) {
      return left.minutesUntilStart - right.minutesUntilStart;
    }

    return bySlots(left, right) || compareDistance(left, right);
  });
}

export function getFeedMatches(
  source: FeedDataSource,
  context: FeedContext,
  preset: FeedPreset = "recommended",
  referenceNow = Date.now(),
) {
  const coords = getReferenceCoords(source, context);
  const bounds = getDateBounds(context, referenceNow);

  const prepared = source.matches
    .filter((match) => isMatchVisible(match, context, referenceNow, bounds))
    .map((match) => {
      const distanceKm = haversineDistance(coords.lat, coords.lng, match.lat, match.lng);
      const minutesUntilStart = Math.max(
        1,
        Math.round((new Date(match.start_at).getTime() - referenceNow) / 60000),
      );
      const status = getStatusMeta(match, minutesUntilStart, referenceNow);

      return {
        ...match,
        sport_type: match.sport_type ?? "futsal",
        region_label: getRegionLabel(match.region_slug),
        distanceKm,
        minutesUntilStart,
        statusLabel: status.label,
        statusTone: status.tone,
        recommendedScore: 0,
        organizer: source.profiles.find((profile) => profile.id === match.creator_profile_id),
        contactAvailable:
          match.contact_type === "openchat" ||
          match.contact_type === "phone" ||
          Boolean(match.contact_link?.trim()),
        urgencyLevel: status.urgencyLevel,
      } satisfies MatchWithMeta;
    });

  const teamSearch = context.mode === "team";
  if (preset !== "recommended") return sortMatches(prepared, preset, teamSearch);

  const recommendation = getTimeRecommendation(referenceNow);
  // Without a chosen city or GPS, a default city-centre distance must not bury other cities.
  const useTravel = Boolean(context.regionSlug) || (context.lat != null && context.lng != null);
  const playerRange = [Infinity, -Infinity];
  const teamRange = [Infinity, -Infinity];
  for (const match of prepared) {
    const team = teamRate(match, teamSearch);
    const range = team ? teamRange : playerRange;
    const fee = team ? match.team_fee ?? 0 : match.fee;
    range[0] = Math.min(range[0], fee);
    range[1] = Math.max(range[1], fee);
  }
  const scored = prepared.map(match => {
    const [minFee, maxFee] = teamRate(match, teamSearch) ? teamRange : playerRange;
    return {
      ...match,
      recommendedScore: getRecommendedScore(
        match, useTravel ? getShortestTravelEstimate(match.distanceKm).minutes : undefined, match.minutesUntilStart,
        minFee, maxFee, match.contactAvailable, recommendation, teamSearch,
      ),
    };
  });

  return sortMatches(scored, preset, teamSearch);
}

export function getFeedSections(items: MatchWithMeta[], referenceNow = Date.now()) {
  const today = kstDateId(referenceNow);

  return {
    immediate: items.filter((match) => match.minutesUntilStart <= 120),
    laterToday: items.filter(
      (match) => match.minutesUntilStart > 120 && kstDateId(Date.parse(match.start_at)) === today,
    ),
    weekend: items.filter((match) => kstDateId(Date.parse(match.start_at)) !== today),
  };
}

export function getMatchById(source: FeedDataSource, id: string, referenceNow = Date.now()) {
  const match = source.matches.find((item) => item.id === id);

  if (!match) {
    return null;
  }

  const region = source.regions.find((item) => item.slug === match.region_slug) ??
    REGION_OPTIONS.find(item => item.slug === match.region_slug) ?? REGION_OPTIONS[0];
  const distanceKm = haversineDistance(region.lat, region.lng, match.lat, match.lng);
  const minutesUntilStart = Math.max(
    1,
    Math.round((new Date(match.start_at).getTime() - referenceNow) / 60000),
  );
  const status = getStatusMeta(match, minutesUntilStart, referenceNow);

  return {
    ...match,
    sport_type: match.sport_type ?? "futsal",
    region_label: getRegionLabel(match.region_slug),
    distanceKm,
    minutesUntilStart,
    statusLabel: status.label,
    statusTone: status.tone,
    recommendedScore: getRecommendedScore(
      match,
      getShortestTravelEstimate(distanceKm).minutes,
      minutesUntilStart,
      match.fee,
      match.fee,
      match.contact_type === "openchat" ||
        match.contact_type === "phone" ||
        Boolean(match.contact_link?.trim()),
      getTimeRecommendation(referenceNow),
    ),
    organizer: source.profiles.find((profile) => profile.id === match.creator_profile_id),
    contactAvailable:
      match.contact_type === "openchat" ||
      match.contact_type === "phone" ||
      Boolean(match.contact_link?.trim()),
    urgencyLevel: status.urgencyLevel,
  } satisfies MatchWithMeta;
}
