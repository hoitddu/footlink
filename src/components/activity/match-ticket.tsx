import { Check, ChevronRight, MapPin } from "lucide-react";
import Link from "next/link";
import { getSkillLevelLabel, getSportLabel } from "@/lib/constants";
import { getMatchFormatLabel } from "@/lib/match-format";
import type { CreateMatchInput, Match, ParticipationRequest } from "@/lib/types";
import { cn, formatTimeRange } from "@/lib/utils";

const date = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short",
});

type SummaryMatch = Match | CreateMatchInput;

export function matchStyle(match: SummaryMatch) {
  const format = getMatchFormatLabel(match)?.replace(/vs?/, "대");
  return [format, getSportLabel(match.sport_type ?? "futsal")].filter(Boolean).join(" ");
}

export function MatchSummary({ match, linked = false }: { match: SummaryMatch; linked?: boolean }) {
  const specs = [
    matchStyle(match), getSkillLevelLabel(match.skill_level),
    match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : null,
  ].filter(Boolean);
  return (
    <div className="rounded-2xl bg-accent-soft p-4 sm:p-5">
      <time dateTime={match.start_at} className="flex flex-wrap gap-x-3 text-sm font-bold text-accent tabular-nums">
        <span>{date.format(new Date(match.start_at))}</span>
        <span>{formatTimeRange(match.start_at, match.duration_minutes)}</span>
      </time>
      <h2 className="my-1 flex items-center justify-between gap-2 text-lg leading-snug font-extrabold tracking-tight wrap-anywhere">
        {match.title}
        {linked && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />}
      </h2>
      <p className="text-[15px] text-muted">{specs.join(" · ")}</p>
      {match.address && (
        <p className="mt-1 flex items-start gap-1 text-[13px] leading-5 text-muted">
          <MapPin aria-hidden className="mt-[3px] size-[14px] shrink-0" />
          <span className="wrap-anywhere">{match.address}</span>
        </p>
      )}
    </div>
  );
}

export function MatchTicket({ match }: { match: Match }) {
  return (
    <Link href={`/match/${encodeURIComponent(match.id)}`} prefetch={false} aria-label={match.title + " 경기 상세 보기"}
      className="group mt-4 block rounded-2xl hover:text-accent">
      <MatchSummary match={match} linked />
    </Link>
  );
}

export function JoinProgress({ status }: { status: ParticipationRequest["status"] }) {
  const current = status === "confirmed" ? 2 : status === "accepted" ? 1 : 0;
  return (
    <ol aria-label="참가 단계" className="mt-4 grid grid-cols-3 gap-1.5">
      {["신청 접수", "모집자 확인", "참가 확정"].map((label, index) => (
        <li key={label} aria-current={index === current ? "step" : undefined}
          className={cn("flex min-w-0 flex-col gap-1.5 text-[12px] tracking-tight",
            index <= current ? "font-bold text-accent" : "font-medium text-muted")}>
          <span className={cn("h-[5px] rounded-full", index <= current ? "bg-accent" : "bg-border")} />
          <span className="inline-flex items-center gap-0.5">
            {index <= current && <Check aria-hidden="true" className="size-[13px] shrink-0" strokeWidth={3} />}
            {label}
          </span>
        </li>
      ))}
    </ol>
  );
}
