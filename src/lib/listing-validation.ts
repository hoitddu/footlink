import { getMatchPositionOptions, REGION_OPTIONS, SKILL_LEVELS } from "@/lib/constants";
import { getContactError } from "@/lib/contact";
import { KST_DAY_MS, kstStartOfDay, normalizeKstDate } from "@/lib/kst";
import type { CreateMatchInput, SubmitParticipationInput, UpdateProfileInput } from "@/lib/types";
import { containsContact } from "@/lib/public-text";
import { haversineDistance } from "@/lib/utils";

export const MAX_NICKNAME_LENGTH = 30;
export const MAX_NOTE_LENGTH = 500;

function validText(value: unknown, limit: number, required = false): value is string {
  return typeof value === "string" && value.length <= limit &&
    !value.includes("\0") && (!required || value.trim().length > 0);
}

function validInteger(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function isSuwonPlace(place: Pick<CreateMatchInput, "address" | "lat" | "lng">): boolean {
  const center = REGION_OPTIONS[0];
  return validText(place.address, 255, true) &&
    /^(?:대한민국\s*)?(?:경기(?:도)?\s*)?수원(?:시|\s|$)/.test(place.address.trim()) &&
    Number.isFinite(place.lat) && Math.abs(place.lat) <= 90 &&
    Number.isFinite(place.lng) && Math.abs(place.lng) <= 180 &&
    haversineDistance(center.lat, center.lng, place.lat, place.lng) <= 18;
}

export function validateListingStart(startAt: string, now = Date.now()): string | null {
  // Require an explicit timezone so the browser and database store the same instant.
  if (typeof startAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:[0-5]\d)$/.test(startAt) ||
    !normalizeKstDate(startAt.slice(0, 10)) || !Number.isFinite(Date.parse(startAt))) {
    return "경기 날짜와 시작 시간을 다시 확인해 주세요.";
  }

  const start = Date.parse(startAt);
  if (start <= now) {
    return "현재 시각보다 늦은 경기 시작 시간을 선택해 주세요.";
  }
  if (start >= kstStartOfDay(now) + 7 * KST_DAY_MS) {
    return "오늘부터 7일 안에 시작하는 경기만 등록할 수 있어요.";
  }
  return null;
}

type VenueTerms = Pick<CreateMatchInput, "venue_confirmed" | "setting" | "settlement" | "venue_rules" | "cancel_policy" | "fee">;

export function validateVenueTerms(input: VenueTerms): string | null {
  if (input.setting !== "indoor" && input.setting !== "outdoor") {
    return "실내 또는 실외를 선택해 주세요.";
  }
  if (input.venue_confirmed !== true) {
    return "해당 날짜와 시간에 구장 예약이 확정됐는지 확인해 주세요.";
  }
  if (input.settlement !== "onsite" && input.settlement !== "advance") {
    return "참가비를 정산할 시점을 선택해 주세요.";
  }
  if (!validInteger(input.fee, 0, 2_147_483_647)) {
    return "1인 참가비를 0원 이상의 정수로 입력해 주세요.";
  }
  if (input.fee === 0 && input.settlement !== "onsite") {
    return "무료 경기에는 사전 정산을 설정할 수 없어요.";
  }
  if (!validText(input.venue_rules, 200, true)) {
    return "비용과 구장 이용 안내를 200자 이내로 입력해 주세요.";
  }
  if (!validText(input.cancel_policy, 200, true)) {
    return "취소·환불 기준을 200자 이내로 입력해 주세요.";
  }
  if (containsContact(input.venue_rules) || containsContact(input.cancel_policy)) {
    return "공개되는 구장 안내와 취소 기준에 연락처나 링크를 넣을 수 없어요.";
  }
  return null;
}

export function validateListing(input: CreateMatchInput, now = Date.now()): string | null {
  if (!input || input.mode !== "solo" || input.listing_type !== "mercenary" ||
    input.min_group_size !== 1 || input.max_group_size !== 1) {
    return "현재는 한 명씩 신청하는 용병 모집만 등록할 수 있어요.";
  }
  if (input.sport_type !== "soccer" && input.sport_type !== "futsal") {
    return "풋살 또는 축구를 선택해 주세요.";
  }
  if (input.sport_type === "futsal"
    ? !["4vs4", "5vs5", "6vs6"].includes(input.futsal_format ?? "")
    : input.futsal_format != null) {
    return "종목에 맞는 경기 방식을 선택해 주세요.";
  }
  const positions = getMatchPositionOptions(input.sport_type);
  if (!Array.isArray(input.position_targets) || input.position_targets.length > positions.length ||
    new Set(input.position_targets).size !== input.position_targets.length ||
    !input.position_targets.every((position) => positions.some(({ value }) => value === position))) {
    return "종목에 맞는 모집 포지션을 선택해 주세요.";
  }
  if (!SKILL_LEVELS.includes(input.skill_level)) {
    return "경기 난이도를 선택해 주세요.";
  }
  if (!validInteger(input.total_slots, 1, 9) || input.total_slots !== input.remaining_slots) {
    return "모집 인원은 1명부터 9명까지 선택할 수 있어요.";
  }
  if (!validInteger(input.fee, 0, 2_147_483_647)) {
    return "1인 참가비를 0원 이상의 정수로 입력해 주세요.";
  }
  if (!validInteger(input.duration_minutes, 30, 330) || input.duration_minutes % 30 !== 0) {
    return "경기 시간은 30분부터 5시간 30분까지 30분 단위로 선택해 주세요.";
  }
  const dateError = validateListingStart(input.start_at, now);
  if (dateError) {
    return dateError;
  }
  if (!validText(input.title, 120, true) || input.region_slug !== "suwon" || !isSuwonPlace(input)) {
    return "수원시 경기장 이름과 주소를 확인해 주세요.";
  }
  if (!validText(input.note, MAX_NOTE_LENGTH)) {
    return `메모는 ${MAX_NOTE_LENGTH}자 이내로 입력해 주세요.`;
  }
  if ([input.title, input.address, input.note].some((text) => containsContact(text))) {
    return "공개되는 경기장 이름·주소·메모에는 연락처나 링크를 넣을 수 없어요.";
  }
  // Legacy demo fixtures predate venue terms. New writes also call validateVenueTerms directly.
  if (["venue_confirmed", "setting", "settlement", "venue_rules", "cancel_policy"].some((key) => key in input)) {
    const error = validateVenueTerms(input);
    if (error) return error;
  }
  return getContactError(input.contact_type, input.contact_link);
}

export function validateProfile(input: UpdateProfileInput): string | null {
  if (!input || !validText(input.nickname, MAX_NICKNAME_LENGTH, true)) {
    return `닉네임을 1자부터 ${MAX_NICKNAME_LENGTH}자까지 입력해 주세요.`;
  }
  if (containsContact(input.nickname)) {
    return "닉네임에 연락처나 링크를 넣을 수 없어요.";
  }
  if (!validInteger(input.age, 19, 99) || !SKILL_LEVELS.includes(input.skill_level)) {
    return "연령대와 실력을 확인해 주세요.";
  }
  if (input.preferred_sport != null && !["soccer", "futsal"].includes(input.preferred_sport)) {
    return "선호 종목을 확인해 주세요.";
  }
  if (input.preferred_mode != null && !["solo", "small_group", "team"].includes(input.preferred_mode)) {
    return "참가 방식을 확인해 주세요.";
  }
  if (!Array.isArray(input.preferred_regions) || input.preferred_regions.length > 20 ||
    !input.preferred_regions.every((region) => validText(region, 50, true))) {
    return "활동 지역을 확인해 주세요.";
  }
  if (input.default_contact_type != null && !["phone", "openchat"].includes(input.default_contact_type)) {
    return "기본 연락 방식을 확인해 주세요.";
  }
  return getContactError("openchat", input.open_chat_link, false) ??
    getContactError("phone", input.phone_number, false);
}

export function validateParticipation(input: SubmitParticipationInput): string | null {
  if (!input || !validText(input.matchId, 128, true)) {
    return "신청할 경기를 다시 선택해 주세요.";
  }
  if (input.requestedCount !== 1) {
    return "용병은 한 명씩 신청할 수 있어요.";
  }
  if (!validText(input.message, MAX_NOTE_LENGTH)) {
    return `참가 메시지는 ${MAX_NOTE_LENGTH}자 이내로 입력해 주세요.`;
  }
  if (containsContact(input.message)) {
    return "참가 메시지에 연락처나 링크를 넣을 수 없어요.";
  }
  return null;
}

// Supabase action IDs are UUIDs. Local demo actions use their own identifiers.
export function assertDatabaseId(id: string) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    throw new Error("대상을 다시 선택해 주세요.");
  }
}

export function assertRequestAction(requestId: string, hostNote?: string) {
  assertDatabaseId(requestId);
  if (hostNote !== undefined && !validText(hostNote, MAX_NOTE_LENGTH)) {
    throw new Error(`메모는 ${MAX_NOTE_LENGTH}자 이내로 입력해 주세요.`);
  }
}
