export const alertCopy = {
  apply: "새 신청이 왔어요. 내 모집에서 결정해 주세요.",
  receipt: "신청을 접수했어요. 참가 확정 안내를 기다려 주세요.",
  confirmed: "참가가 확정됐어요. 내 신청에서 장소와 연락처를 확인하세요.",
  accepted: "진행 중인 신청이 있어요. 내 신청에서 남은 시간을 확인하세요.",
  rejected: "이번 신청은 선정되지 않았어요.",
  expired: "이번 신청은 종료됐어요. 다른 경기를 찾아보세요.",
  cancel_request: "참가 취소 요청이 왔어요. 내 모집에서 확인하세요.",
  cancel_received: "취소 요청을 접수했어요. 승인 전에는 자리가 유지돼요.",
  cancel_approved: "참가 취소가 승인됐어요.",
  withdrawn: "참가자 한 명이 신청을 취소했어요.",
  cancelled: "경기 전체가 취소됐어요. 구장을 방문하지 마세요.",
  hold: "경기가 보류됐어요. 이동을 멈추고 운영 안내를 확인해 주세요.",
  resume: "보류가 해제됐어요. 출발 전 내 활동에서 최신 상태를 확인하세요.",
  incident: "중요 신고가 접수됐어요. 운영 화면을 확인해 주세요.",
};
export const deliveryLabel = {
  sent: "발송 접수 · 수신 미확인", queued: "발송 대기", leased: "발송 중",
  failed: "발송 실패 · 직접 안내", manual: "직접 안내 필요",
};
export type Alert = {
  id: string; kind: keyof typeof alertCopy; state: keyof typeof deliveryLabel; created_at: string;
  start_at: string | null; recipient: string | null; escalate: boolean;
};
