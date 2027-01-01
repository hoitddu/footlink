import { getRegionLabel, REGION_OPTIONS } from "@/lib/constants";
import { KST_DAY_MS, kstDateId, kstStartOfDay, kstWeekday, normalizeKstDate } from "@/lib/kst";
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

  const fallback = source.regions.find((region) => region.slug === context.regionSlug) ?? source.regions[0];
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

function isMatchVisible(
  match: Match,
  context: FeedContext,
  referenceNow: number,
  bounds: ReturnType<typeof getDateBounds>,
) {
  if (match.status !== "open" || match.remaining_slots <= 0) {
    return false;
  }

  if (match.listing_type !== "mercenary") {
    return false;
  }

  if (context.sport !== "all" && (match.sport_type ?? "futsal") !== context.sport) {
    return false;
  }

  if (context.onlyLastSpot && match.remaining_slots !== 1) return false;
  if (context.skillLevel && match.skill_level !== context.skillLevel) return false;
  if (context.setting && match.setting !== context.setting) return false;
  if (context.maxFee !== undefined && match.fee > context.maxFee) return false;

  const startAt = Date.parse(match.start_at);
  if (!Number.isFinite(startAt) || startAt >= kstStartOfDay(referenceNow) + 7 * KST_DAY_MS) return false;
  if (context.evening && startAt - kstStartOfDay(startAt) < 18 * 3_600_000) return false;
  return startAt > referenceNow && startAt >= bounds.start && startAt < bounds.endExclusive;
}

function getStatusMeta(match: Match, minutesUntilStart: number, referenceNow: number) {
  if (match.status !== "open" || match.remaining_slots <= 0) {
    return { label: "마감", tone: "calm" as const, urgencyLevel: "closed" as const };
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

function getRecommendedScore(
  match: Match,
  travelMinutes: number,
  minutesUntilStart: number,
  minFee: number,
  maxFee: number,
  contactAvailable: boolean,
) {
  const timeScore = getTimePriorityScore(minutesUntilStart);
  const closingScore = getClosingPriorityScore(match.remaining_slots);
  const travelScore = hasVenueCoordinates(match) ? getTravelPriorityScore(travelMinutes) : 0;
  const feeScore = getFeePriorityScore(match.fee, minFee, maxFee);

  let bonus = 0;

  if (match.remaining_slots === 1 && minutesUntilStart <= 180) {
    bonus += 12;
  }

  if (contactAvailable) {
    bonus += 4;
  }

  if (hasVenueCoordinates(match) && travelMinutes >= 50) {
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

function sortMatches(matchesWithMeta: MatchWithMeta[], preset: FeedPreset) {
  const items = [...matchesWithMeta];

  if (preset === "recommended") {
    return items.sort((left, right) => {
      if (right.recommendedScore !== left.recommendedScore) {
        return right.recommendedScore - left.recommendedScore;
      }

      if (left.minutesUntilStart !== right.minutesUntilStart) {
        return left.minutesUntilStart - right.minutesUntilStart;
      }

      if (left.remaining_slots !== right.remaining_slots) {
        return left.remaining_slots - right.remaining_slots;
      }

      return compareDistance(left, right);
    });
  }

  if (preset === "distance") {
    return items.sort((left, right) => {
      const byDistance = compareDistance(left, right);
      if (byDistance) return byDistance;

      if (left.minutesUntilStart !== right.minutesUntilStart) {
        return left.minutesUntilStart - right.minutesUntilStart;
      }

      return left.remaining_slots - right.remaining_slots;
    });
  }

  if (preset === "fee") {
    return items.sort((left, right) => {
      if (left.fee !== right.fee) {
        return left.fee - right.fee;
      }

      if (left.minutesUntilStart !== right.minutesUntilStart) {
        return left.minutesUntilStart - right.minutesUntilStart;
      }

      return compareDistance(left, right);
    });
  }

  if (preset === "closing") {
    return items.sort((left, right) => {
      if (left.remaining_slots !== right.remaining_slots) {
        return left.remaining_slots - right.remaining_slots;
      }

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

    if (left.remaining_slots !== right.remaining_slots) {
      return left.remaining_slots - right.remaining_slots;
    }

    return compareDistance(left, right);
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

  const feeValues = prepared.map((match) => match.fee);
  const minFee = feeValues.length > 0 ? Math.min(...feeValues) : 0;
  const maxFee = feeValues.length > 0 ? Math.max(...feeValues) : 0;

  const scored = prepared.map((match) => ({
    ...match,
    recommendedScore: getRecommendedScore(
      match,
      getShortestTravelEstimate(match.distanceKm).minutes,
      match.minutesUntilStart,
      minFee,
      maxFee,
      match.contactAvailable,
    ),
  }));

  return sortMatches(scored, preset);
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

  const region = source.regions.find((item) => item.slug === match.region_slug) ?? source.regions[0];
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
    ),
    organizer: source.profiles.find((profile) => profile.id === match.creator_profile_id),
    contactAvailable:
      match.contact_type === "openchat" ||
      match.contact_type === "phone" ||
      Boolean(match.contact_link?.trim()),
    urgencyLevel: status.urgencyLevel,
  } satisfies MatchWithMeta;
}
