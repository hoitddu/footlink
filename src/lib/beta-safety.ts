import type { BetaStats } from "@/lib/beta-kpi";
import { ACCOUNT_CASES } from "@/lib/current-profile-beta";
import { containsContact } from "@/lib/public-text";

export const reports = {
  fraud: "허위 경기", harassment: "괴롭힘", money: "금전·환불 문제",
  privacy: "연락처 악용", absence: "무단 불참", safety: "현장 안전",
} as const;
export const kinds = { ...reports, ...ACCOUNT_CASES };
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
  stats: BetaStats; control: { recruiting: boolean; seats: number };
  checks: Record<string, string>; cases: OpsCase[];
  refunds: { id: string; title: string; nickname: string; start: string; refund_status: "unknown" | "pending"; prepaid: boolean }[];
  cancellations: { id: string; title: string; nickname: string; created: string; start: string }[];
};
export const gates = {
  P01: "권한 축소·기록 보존", P02: "공개·개인 정보 분리", P03: "역할별 접근 검증",
  P04: "중복·정원 검증", P05: "참가·경기 취소", P06: "연락 지연·만료",
  P07: "다른 기기에서 복구", P08: "처리방침·권리 요청 검토", P09: "연령·현장 안전",
  P10: "신고·차단 대응", P11: "비용·취소·환불", P12: "반복 등록 제한",
  P13: "상태 확인·대체 담당", P14: "복구 연습", P15: "실기기·접근성",
  S01: "대관·실경기 확인", S02: "빈 목록 대응", S03: "참여 의견 수집",
  M01: "측정값 대조", M02: "모집·출석 표본 확인",
  G01: "초대 시험 책임자 승인", G02: "확대 검토 기록",
};
export function validEvidence(text: string, max: number) {
  return text.trim().length >= 2 && text.length <= max && !text.includes("\0") && !containsContact(text);
}
export function canOpen(checks: Record<string, string>, seats: number) {
  return [5,10,30].includes(seats) &&
    Object.keys(gates).every((key) =>
      !(key.startsWith("P") || key === "M01" || (seats > 5 && ["S01","S02","G01"].includes(key))) ||
      Boolean(checks[key]?.trim()),
    );
}
export const shortDate = (date: string) => new Intl.DateTimeFormat("ko-KR", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul", hourCycle: "h23",
}).format(new Date(date));
