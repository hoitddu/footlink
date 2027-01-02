import type { BetaStats } from "@/lib/beta-kpi";
import { ACCOUNT_CASES } from "@/lib/current-profile-beta";
import { containsContact } from "@/lib/public-text";

export const reports = {
  fraud: "허위 경기", harassment: "괴롭힘", money: "금전·환불 문제",
  privacy: "연락처 악용", absence: "무단 불참", safety: "현장 안전",
} as const;
export const kinds = { ...reports, ...ACCOUNT_CASES, attendance_correction: "출석 기록 정정" };
export const decisions = {
  review: "검토 시작", hold: "경기 노출·연락 중지", release: "경기 제한 해제",
  suspend: "대상 계정 제한", restore: "계정 제한 해제", resolve: "처리 완료",
} as const;
export const states = { open: "접수", reviewing: "처리 중", resolved: "처리 완료" };
export type SafetyCase = {
  id: string; created: string; kind: keyof typeof kinds; status: keyof typeof states; reply: string | null;
};
export type OpsCase = SafetyCase & {
  match_id: string | null; target_id: string | null; title: string | null;
  nickname: string | null; note: string; held: boolean; suspended: boolean;
};
export type Inbox = { cases: SafetyCase[]; blocks: { id: string; nickname: string }[] };
export type Dashboard = {
  verified_operators?: number; open_critical?: number; safeguards_ok?: boolean;
  independent_review_count?: number; held_games?: number;
  stats: BetaStats; control: {
    recruiting: boolean; seats: number; pilot?: boolean; stage?: number; stage_at?: string;
    direct_release?: boolean; direct_at?: string | null;
  };
  games?: { id: string; title: string; start_at: string; remaining_slots: number }[];
  roster?: { id: string; nickname: string | null; since: string }[];
  erased?: string[];
  checks: Record<string, string>; cases: OpsCase[];
  refunds: { id: string; version: number; title: string; nickname: string; start: string; refund_status: "unknown" | "pending"; prepaid: boolean }[];
  cancellations: { id: string; title: string; nickname: string; created: string; start: string; escalate: boolean }[];
};
export const DIRECT_CAPACITY = 100;
export const minimumOperators = (direct: boolean) => direct ? 1 : 2;
export function validGroupCapacity(value: number) {
  return Number.isSafeInteger(value) && value >= 1 && value <= DIRECT_CAPACITY;
}

export const gates = {
  P01: "권한 축소·기록 보존", P02: "공개·개인 정보 분리", P03: "역할별 접근 검증",
  P04: "중복·정원 검증", P05: "참가·경기 취소", P06: "확정 전 비공개·기한 만료·개별 수신 확인",
  P07: "두 계정으로 다른 기기에서 재로그인·복구 및 기록 분리 확인", P08: "처리방침·비회원 문의 회신·실제 삭제 검증", P09: "연령·현장 안전",
  P10: "중대 신고 즉시 보류·해제 훈련", P11: "비용·취소·환불", P12: "반복 등록 제한",
  P13: "운영 인원·부재 시 초대 중지·비영리 이용과 무료 한도", P14: "가동 감시·격리 복원·삭제 목록 대조", P15: "실기기 5인 리허설·접근성",
  S01: "첫 30경기 대관 대조 절차·시험 경기 확인", S02: "빈 목록 대응·알림 20건 중 19건 1분 내, 누락 0건", S03: "참여 의견 수집",
  M01: "측정값 대조", M02: "모집·출석 표본 확인",
  G01: "5인 시험 결과·10인 확대 책임자 승인", G02: "10인 시험 결과·30인 확대 책임자 승인",
};
export function validEvidence(text: string, max: number) {
  return text.trim().length >= 2 && text.length <= max && !text.includes("\0") && !containsContact(text);
}
export function requiredChecks(seats: number) {
  return (Object.keys(gates) as Array<keyof typeof gates>).filter(key =>
    key.startsWith("P") || key === "M01" || (seats > 5 && ["S01","S02"].includes(key)) ||
    (seats > 5 && key === "G01") || (seats === 30 && key === "G02"));
}
export function canOpen(checks: Record<string, string>, seats: number) {
  return [5,10,30].includes(seats) &&
    requiredChecks(seats).every(key => Boolean(checks[key]?.trim()));
}
export function staffingReady(model: Pick<Dashboard, "verified_operators" | "open_critical" | "safeguards_ok">, direct = false) {
  return typeof model.verified_operators === "number" && Number.isSafeInteger(model.verified_operators) &&
    model.verified_operators >= minimumOperators(direct) &&
    typeof model.open_critical === "number" && Number.isSafeInteger(model.open_critical) && model.open_critical >= 0 &&
    (model.safeguards_ok === undefined ? model.open_critical === 0 : model.safeguards_ok === true);
}
export const shortDate = (date: string) => new Intl.DateTimeFormat("ko-KR", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul", hourCycle: "h23",
}).format(new Date(date));
