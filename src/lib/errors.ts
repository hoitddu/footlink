const APP_ERROR_MESSAGES = {
  LISTING_LOCKED: "신청이 접수됐거나 모집 내용이 바뀌었어요. 내 활동에서 다시 확인해 주세요.",
  LISTING_DUPLICATE: "같은 시간에 이 구장의 모집 글이 이미 있어요. 내 활동에서 확인해 주세요.",
  TERMS_CHANGED: "경기 조건이 바뀌었어요. 새로고침하고 날짜와 비용을 다시 확인해 주세요.",
  REQUEST_EXPIRED: "확정 기한이 끝났어요. 내 활동을 새로 불러와 주세요.",
  REQUEST_STATE_CHANGED: "신청 상태가 바뀌었어요. 내 활동에서 확인해 주세요.",
  RATE_LIMIT_HOUR: "한 시간 동안 요청 가능한 횟수를 넘었어요. 한 시간 뒤 다시 시도하거나 도움을 요청하세요.",
  INVITE_REQUIRED: "경기 신청이나 모집을 시작할 때 로그인과 성인 확인을 마쳐 주세요.",
  NOT_ELIGIBLE: "신청할 수 없는 경기예요. 내 계정과 차단 상태를 확인하세요.",
  MATCH_ON_HOLD: "운영자가 확인 중인 경기예요. 재개 안내 전에는 방문하지 마세요.",
  PRIVATE_TEXT: "공개 글에 연락처나 링크를 넣을 수 없어요.",
  INVALID_LISTING: "구장 예약과 모집 조건을 다시 확인해 주세요.",
  AUTH_REQUIRED: "인증 세션이 준비되지 않았습니다. 새로고침 후 다시 시도해 주세요.",
  PROFILE_REQUIRED: "프로필을 먼저 저장해 주세요.",
  CONTACT_LINK_REQUIRED: "연락 정보를 입력해 주세요.",
  OWN_MATCH_REQUEST_FORBIDDEN: "내가 만든 매치에는 참가 요청을 보낼 수 없습니다.",
  MATCH_CLOSED: "이미 마감된 매치입니다.",
  MATCH_START_IN_PAST: "현재 시각보다 지난 경기 시간으로는 모집할 수 없습니다.",
  INSUFFICIENT_REMAINING_SLOTS: "남은 자리가 부족합니다. 다른 요청이 먼저 확정됐습니다.",
  REQUEST_COUNT_EXCEEDS_REMAINING: "남은 자리보다 많은 인원을 요청할 수 없습니다.",
  MATCH_DELETE_HAS_ACCEPTED_REQUESTS: "이미 수락된 참가자가 있는 모집은 마감할 수 없습니다.",
  PROFILE_SAVE_INCOMPLETE: "프로필 저장이 완전하지 않습니다. 다시 시도해 주세요.",
} as const;

export type AppErrorCode = keyof typeof APP_ERROR_MESSAGES;

function getRawErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "object" && error !== null && "message" in error) {
    const { message } = error as { message?: unknown };

    if (typeof message === "string") {
      return message;
    }
  }

  return null;
}

function isAppErrorCode(value: string): value is AppErrorCode {
  return Object.prototype.hasOwnProperty.call(APP_ERROR_MESSAGES, value);
}

function isUserFacingMessage(message: string) {
  return /[가-힣]/.test(message);
}

export function createAppError(code: AppErrorCode) {
  return new Error(code);
}

export function isAppError(error: unknown): error is Error {
  const message = getRawErrorMessage(error);

  return message ? isAppErrorCode(message) : false;
}

export function getAppErrorCode(error: unknown) {
  const message = getRawErrorMessage(error);

  return message && isAppErrorCode(message) ? message : null;
}

export function requiresProfileSetup(error: unknown) {
  const code = getAppErrorCode(error);

  return code === "AUTH_REQUIRED" || code === "PROFILE_REQUIRED";
}

export function getUserFacingErrorMessage(error: unknown, fallbackMessage: string) {
  const message = getRawErrorMessage(error);

  if (!message) {
    return fallbackMessage;
  }

  if (isAppErrorCode(message)) {
    return APP_ERROR_MESSAGES[message];
  }

  return isUserFacingMessage(message) ? message : fallbackMessage;
}

export function toUserFacingError(error: unknown, fallbackMessage: string) {
  return new Error(getUserFacingErrorMessage(error, fallbackMessage));
}

// Only a recognized code may cross the Server Action boundary on failure.
// Unexpected database, auth and transport errors must not be serialized to the page.
type ActionResult<T> = { ok: true; value: T } | { ok: false; code: AppErrorCode | null };
export async function safeAction<T>(run: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, code: getAppErrorCode(error) };
  }
}

export function unwrapAction<T>(result: ActionResult<T>): T {
  if (!result.ok) throw new Error(result.code ?? "ACTION_FAILED");
  return result.value;
}
