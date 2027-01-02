import { Check, ChevronRight, MapPin } from "lucide-react";
import Link from "next/link";
import type { Match, ParticipationRequest } from "@/lib/types";
import { cn, formatTimeRange } from "@/lib/utils";

const date = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short",
});

export function MatchTicket({ match }: { match: Match }) {
  const kickoff = new Date(match.start_at);
  const parts = date.formatToParts(kickoff);
  const day = parts.find((item) => item.type === "day")?.value;
  const month = parts.find((item) => item.type === "month")?.value;
  const weekday = parts.find((item) => item.type === "weekday")?.value;
  return (
    <div className="mt-3 flex items-start gap-3">
      <time dateTime={match.start_at}
        className="flex w-[62px] shrink-0 flex-col items-center overflow-hidden rounded-[13px] bg-[#244ff1] pb-2 text-white">
        <span className="mb-1 w-full bg-[#1639c8] py-1 text-center text-[12px] font-bold">{month}월 · {weekday}</span>
        <span className="text-[28px] leading-8 font-black tracking-[-0.05em] tabular-nums">{day}</span>
      </time>
      <div className="min-w-0 flex-1">
        <h2 className="text-[21px] leading-tight font-extrabold tracking-[-0.04em] text-[#101828]">
          <Link href={`/match/${encodeURIComponent(match.id)}`} prefetch={false}
            className="group flex min-h-11 items-center justify-between gap-1 wrap-anywhere hover:text-[#244ff1]">
            <span>{match.title}<span className="sr-only"> 경기 상세 보기</span></span>
            <ChevronRight aria-hidden="true" className="size-[17px] shrink-0 text-[#556277] transition-transform group-hover:translate-x-0.5" />
          </Link>
        </h2>
        <p className="mt-1 text-[16px] leading-5 font-bold tracking-tight tabular-nums text-[#101828]">
          {formatTimeRange(match.start_at, match.duration_minutes)}
        </p>
        {match.address && <p className="mt-1 flex items-start gap-1 text-[13px] leading-5 text-[#556277]">
          <MapPin aria-hidden="true" className="mt-[3px] size-[14px] shrink-0" />
          <span className="wrap-anywhere">{match.address}</span>
        </p>}
      </div>
    </div>
  );
}

export function JoinProgress({ status }: { status: ParticipationRequest["status"] }) {
  const current = status === "confirmed" ? 2 : status === "accepted" ? 1 : 0;
  return (
    <ol aria-label="참가 단계" className="mt-4 grid grid-cols-3 gap-1.5 border-t border-dashed border-[#d1d8e4] pt-4">
      {["신청 접수", "모집자 확인", "참가 확정"].map((label, index) => (
        <li key={label} aria-current={index === current ? "step" : undefined}
          className={cn("flex min-w-0 flex-col gap-1.5 text-[12px] tracking-tight",
            index <= current ? "font-bold text-[#2145c7]" : "font-medium text-[#556277]")}>
          <span className={cn("h-[5px] rounded-full", index <= current ? "bg-[#244ff1]" : "bg-[#e4e9f1]")} />
          <span className="inline-flex items-center gap-0.5">
            {index <= current && <Check aria-hidden="true" className="size-[13px] shrink-0" strokeWidth={3} />}
            {label}
          </span>
        </li>
      ))}
    </ol>
  );
}
