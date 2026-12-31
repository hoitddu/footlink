import type { Match } from "@/lib/types";

export function VenueTerms({ match }: { match: Pick<Match, "venue_confirmed" | "setting" | "settlement" | "cancel_policy" | "venue_rules" | "fee"> }) {
  if (!match.venue_confirmed) return null;
  return (
    <div className="space-y-1.5 border-t border-[#d5e3da] pt-3 text-sm leading-5 wrap-anywhere">
      <p className="font-bold">{match.setting === "indoor" ? "실내" : "야외"} · 모집자가 예약 확인
        {match.fee > 0 && (match.settlement === "onsite" ? " · 현장 정산" : " · 사전 정산")}</p>
      <p className="whitespace-pre-line text-[#42584e]">{match.venue_rules}</p>
      <p className="text-[#42584e]">취소·환불 · {match.cancel_policy}</p>
      {match.settlement === "advance" && match.fee > 0 &&
        <p className="font-medium text-[#923415]">송금 전 구장 예약과 환불 조건을 직접 확인하세요. 풋링크가 결제나 환불을 대행하지 않아요.</p>}
    </div>
  );
}
