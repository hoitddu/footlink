import { getMatchPositionOptions, SKILL_LEVELS } from "@/lib/constants";
import { getContactError } from "@/lib/contact";
import { KST_DAY_MS, kstStartOfDay, normalizeKstDate } from "@/lib/kst";
import type { CreateMatchInput, SubmitParticipationInput, UpdateProfileInput } from "@/lib/types";
import { containsContact } from "@/lib/public-text";
import { publicGroundStatus } from "@/lib/venue-identity";
import { SLOT_ROLES } from "@/lib/recruitment";
import { venueRegion } from "@/lib/venue-regions";

export const MAX_NICKNAME_LENGTH = 30;
export const MAX_NOTE_LENGTH = 500;
export const MAX_LISTING_FEE = 2_147_483_647;

function validText(value: unknown, limit: number, required = false): value is string {
  return typeof value === "string" && value.length <= limit &&
    !value.includes("\0") && (!required || value.trim().length > 0);
}

function validInteger(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function isSuwonPlace(place: Pick<CreateMatchInput, "address" | "lat" | "lng">): boolean {
  return venueRegion(place) === "suwon";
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

type VenueTerms = Pick<CreateMatchInput, "venue_confirmed" | "setting" | "settlement" | "venue_rules" | "cancel_policy" | "fee" | "team_fee">;

function validateFees(input: Pick<CreateMatchInput, "fee" | "team_fee">) {
  if (!validInteger(input.fee, 0, MAX_LISTING_FEE)) return "1인 참가비를 0원 이상의 정수로 입력해 주세요.";
  if (input.team_fee != null && !validInteger(input.team_fee, 0, MAX_LISTING_FEE)) {
    return "상대팀 참가비를 0원 이상의 정수로 입력해 주세요.";
  }
  return null;
}

export function validateVenueTerms(input: VenueTerms): string | null {
  if (input.setting !== "indoor" && input.setting !== "outdoor") {
    return "실내 또는 실외를 선택해 주세요.";
  }
  if (input.venue_confirmed !== true) {
    return "해당 날짜와 시간에 구장 예약이 확정됐는지 확인해 주세요.";
  }
  if (input.settlement !== "onsite") {
    return "풋링크에서는 현장 정산만 가능해요.";
  }
  const feeError = validateFees(input);
  if (feeError) return feeError;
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
    return "개인 또는 상대팀별로 한 건씩 신청을 받는 모집만 등록할 수 있어요.";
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
  const withTeam = input.team_fee != null;
  if (!validInteger(input.total_slots, withTeam ? 0 : 1, 9) || input.total_slots !== input.remaining_slots) {
    return "개인은 1~9명, 상대팀은 한 팀까지 모집할 수 있어요.";
  }
  if (input.team_remaining !== undefined && input.team_remaining !== withTeam) {
    return "상대팀 모집 여부와 참가비를 확인해 주세요.";
  }
  if (!input.total_slots && (input.fee !== 0 || input.position_targets.length)) {
    return "상대팀만 모집할 때는 개인 참가비와 포지션을 설정할 수 없어요.";
  }
  const slots = input.position_slots === undefined ? {} : input.position_slots;
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) return "포지션별 인원을 확인해 주세요.";
  const counts = Object.entries(slots);
  if (counts.length) {
    const allowed = input.sport_type === "futsal" ? ["goalkeeper", "field"] : positions.map(option => String(option.value));
    if (counts.some(([role, count]) => !allowed.includes(role) || !validInteger(count, 1, 9)) ||
        counts.reduce((total, [, count]) => total + count, 0) !== input.total_slots ||
        input.position_targets.some(role => !Object.hasOwn(slots, role))) {
      return "포지션별 인원 합계가 개인 모집 인원과 맞는지 확인해 주세요.";
    }
  }
  const remaining = input.position_remaining;
  if (remaining !== undefined && (!remaining || typeof remaining !== "object" || Array.isArray(remaining) ||
      Object.keys(remaining).length !== counts.length ||
      Object.entries(remaining).some(([role, count]) => !counts.some(([key, n]) => role === key && n === count)))) {
    return "처음 등록할 때는 포지션별로 모든 자리가 비어 있어야 해요.";
  }
  const feeError = validateFees(input);
  if (feeError) return feeError;
  if (!validInteger(input.duration_minutes, 30, 330) || input.duration_minutes % 30 !== 0) {
    return "경기 시간은 30분부터 5시간 30분까지 30분 단위로 선택해 주세요.";
  }
  const dateError = validateListingStart(input.start_at, now);
  if (dateError) {
    return dateError;
  }
  const region = venueRegion(input);
  if (!validText(input.title, 120, true) || !region || input.region_slug !== region) {
    return "경기장 이름과 주소, 지도 위치가 선택한 지역과 일치하는지 확인해 주세요.";
  }
  if (publicGroundStatus({name:input.title, address:input.address, lat:input.lat, lng:input.lng}) === "conflict") {
    return "수원시 구장 목록의 주소·위치와 달라요. 경기장 찾기에서 다시 선택하세요.";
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
    return "개인은 한 명씩, 상대팀은 한 팀씩 신청할 수 있어요.";
  }
  if (input.requestRole != null && input.requestRole !== "team" && !SLOT_ROLES.includes(input.requestRole)) {
    return "신청할 포지션이나 상대팀을 선택해 주세요.";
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
