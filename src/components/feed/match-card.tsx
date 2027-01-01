import Link from "next/link";
import { ArrowUpRight, MapPin } from "lucide-react";
import { trackBeta } from "@/lib/beta-events";
import { getMatchPositionLabel, getSkillLevelLabel, getSportLabel } from "@/lib/constants";
import { hasVenueCoordinates } from "@/lib/feed";
import { getMatchFormatLabel } from "@/lib/match-format";
import type { MatchWithMeta } from "@/lib/types";
import { formatDistanceValue, formatFee, formatTimeRange } from "@/lib/utils";
import styles from "./feed.module.css";

const schedule = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short",
});

export function MatchCard({ match, detailHref, showDate, hasPosition }: {
  match: MatchWithMeta;
  detailHref: string;
  showDate: boolean;
  hasPosition: boolean;
}) {
  const type = match.sport_type ?? "futsal";
  const specs = [
    getMatchFormatLabel(match), getSkillLevelLabel(match.skill_level),
    match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : "",
    ...match.position_targets.map(getMatchPositionLabel),
  ].filter(Boolean);
  const address = match.address?.replace(/^(대한민국\s*)?(경기(도)?\s*)?수원시\s+/,"").trim();
  const street = address?.endsWith(match.title) ? address.slice(0,-match.title.length).trim() : address;
  const [start, end] = formatTimeRange(match.start_at, match.duration_minutes).split(" – ");
  return (
    <Link href={detailHref} onClick={() => { void trackBeta("card_click"); }} prefetch={false} className={styles.gameLink}>
      <article className={styles.game}>
        <time dateTime={match.start_at}>
          {showDate && <small>{schedule.format(new Date(match.start_at))}</small>}
          <strong>{start}</strong><span> – {end}</span>
        </time>
        <div className={styles.venue}>
          <h2>{match.title}</h2>
          <p><MapPin size={14} aria-hidden/><span>{street || match.region_label}
            {hasPosition && hasVenueCoordinates(match) && ` · 직선 ${formatDistanceValue(match.distanceKm)}`}</span>
          </p>
        </div>
        <div className={styles.specs}>
          <span data-sport={type}>{getSportLabel(type)}</span>
          <span>{specs.join(" · ")}</span>
        </div>
        <div className={styles.slot} data-last={match.remaining_slots === 1}>{match.remaining_slots}자리 남음</div>
        <div className={styles.fee}>{match.fee === 0 ? "무료" : formatFee(match.fee)}<ArrowUpRight size={17} aria-hidden/></div>
      </article>
    </Link>
  );
}
