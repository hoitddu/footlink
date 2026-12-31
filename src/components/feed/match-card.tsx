import { trackBeta } from "@/lib/beta-events";
import Link from "next/link";
import { ArrowUpRight, MapPin } from "lucide-react";
import { getMatchPositionLabel, getSkillLevelLabel, getSportLabel } from "@/lib/constants";
import { hasVenueCoordinates } from "@/lib/feed";
import { getMatchFormatLabel } from "@/lib/match-format";
import type { MatchWithMeta } from "@/lib/types";
import { cn, formatDistanceValue, formatFee, formatTimeRange } from "@/lib/utils";

const schedule = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short",
});

export function MatchCard({
  match, detailHref, showDate, hasPosition,
}: {
  match: MatchWithMeta;
  detailHref: string;
  showDate: boolean;
  hasPosition: boolean;
}) {
  const sport = getSportLabel(match.sport_type ?? "futsal");
  const specs = [sport, getMatchFormatLabel(match), getSkillLevelLabel(match.skill_level),
    match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : "",
    ...match.position_targets.map(getMatchPositionLabel)].filter(Boolean);
  const lastSpot = match.remaining_slots === 1;
  const timeRange = formatTimeRange(match.start_at, match.duration_minutes);
  const located = hasVenueCoordinates(match);
  return (
    <Link href={detailHref} onClick={() => { void trackBeta("card_click"); }} prefetch={false} className="group block rounded-[20px] transition active:scale-[.99]">
      <article className="surface-card rounded-[20px] px-4 py-4 transition group-hover:border-[#91ae9f]">
        <div className="flex items-center justify-between gap-2">
          <time dateTime={match.start_at} className="flex flex-wrap items-center gap-x-2 font-bold tabular-nums">
            {showDate && <span className="text-sm text-[#50635d]">{schedule.format(new Date(match.start_at))}</span>}
            <span className={timeRange.includes("다음 날") ? "text-sm" : "text-[17px] text-[#092e27]"}>{timeRange}</span>
          </time>
          <span className={cn("shrink-0 rounded-lg px-2.5 py-1 text-[13px] font-bold", lastSpot ? "bg-[#c5fb5c] text-[#092e27]" : "bg-[#edf5f0] text-[#15583f]")}>
            {match.remaining_slots}자리 남음
          </span>
        </div>
        <h2 className="mt-2 text-[20px] leading-snug font-extrabold tracking-tight">{match.title}</h2>
        <p className="mt-1.5 flex items-start gap-1 text-sm text-[#50635d]">
          <MapPin size={15} className="mt-0.5 shrink-0" />
          <span>{match.address || match.region_label}{hasPosition && located && ` · 직선 ${formatDistanceValue(match.distanceKm)}`}</span>
        </p>
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#e7ece9] pt-3">
          <span className="text-sm leading-6 font-medium text-[#42584e]">{specs.join(" · ")}</span>
          <span className="flex shrink-0 items-center gap-1 font-bold text-[#092e27]">
            {match.fee === 0 ? "무료" : formatFee(match.fee)}
            <ArrowUpRight size={17} aria-hidden="true" />
          </span>
        </div>
      </article>
    </Link>
  );
}
