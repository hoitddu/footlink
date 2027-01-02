import { CalendarDays, ShieldCheck, TriangleAlert } from "lucide-react";

import type { Match } from "@/lib/types";

export function VenueTerms({ match }: { match: Pick<Match, "venue_confirmed" | "venue_verified" | "venue_self_verified" | "setting" | "settlement" | "cancel_policy" | "venue_rules" | "fee" | "team_fee"> }) {
  if (!match.venue_confirmed) return null;

  return (
    <div className="space-y-3 border-t border-[#e4e8f0] pt-4 text-sm leading-6 wrap-anywhere">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
        {match.venue_verified && match.venue_self_verified ? (
          <><CalendarDays aria-hidden className="size-4" />모집자인 운영자가 직접 확인</>
        ) : match.venue_verified ? (
          <><ShieldCheck aria-hidden className="size-4 text-[#244ff1]" />운영자가 예약 내역 대조</>
        ) : (
          <><CalendarDays aria-hidden className="size-4" />모집자가 예약 확인 · 운영자 대조 전</>
        )}
        <span className="text-[#556277]">· {match.setting === "indoor" ? "실내" : "실외"}</span>
        {(match.fee > 0 || (match.team_fee ?? 0) > 0) && <span className="text-[#556277]">· {match.settlement === "onsite" ? "현장 정산" : "사전 정산"}</span>}
      </p>
      <div className="rounded-xl bg-[#f4f6fa] px-3.5 py-3 text-[#38465d]">
        <p className="whitespace-pre-line">{match.venue_rules}</p>
        <p className="mt-2 border-t border-[#dfe5ee] pt-2">
          <strong className="mr-2 text-[#101828]">취소·환불</strong>{match.cancel_policy}
        </p>
      </div>
      {match.settlement === "advance" && (match.fee > 0 || (match.team_fee ?? 0) > 0) && (
        <p className="flex gap-2 rounded-xl bg-[#fff5e8] p-3 font-medium text-[#84400c]">
          <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />
          송금 전 예약과 환불 조건을 확인하세요. 풋링크는 결제나 환불을 대행하지 않아요.
        </p>
      )}
    </div>
  );
}
