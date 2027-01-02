import Link from "next/link";
import { ArrowUpRight, MapPin } from "lucide-react";
import { trackBeta } from "@/lib/beta-events";
import { getMatchPositionLabel, getSkillLevelLabel, getSportLabel } from "@/lib/constants";
import { hasVenueCoordinates } from "@/lib/feed";
import { getMatchFormatLabel } from "@/lib/match-format";
import { roleSummary } from "@/lib/recruitment";
import type { MatchWithMeta } from "@/lib/types";
import { formatDistanceValue, formatFee, formatTimeRange } from "@/lib/utils";
import styles from "./feed.module.css";

const schedule = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short",
});

function feeLabel(fee: number) {
  return fee === 0 ? "무료" : formatFee(fee);
}

export function MatchCard({ match, detailHref, showDate, hasPosition, teamSearch = false }: {
  match: MatchWithMeta;
  detailHref: string;
  showDate: boolean;
  hasPosition: boolean;
  teamSearch?: boolean;
}) {
  const type = match.sport_type ?? "futsal";
  const roles = roleSummary(match);
  const hasPlayers = match.remaining_slots > 0;
  const teamPrice = match.team_fee != null && match.team_remaining ? "팀당 " + feeLabel(match.team_fee) : "";
  const teamFirst = Boolean(teamPrice) && (!hasPlayers || teamSearch);
  const playerPrice = (teamPrice ? "1인 " : "") + feeLabel(match.fee);
  const specs = [
    getMatchFormatLabel(match), getSkillLevelLabel(match.skill_level),
    match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : "",
    ...(hasPlayers && !roles ? match.position_targets.map(getMatchPositionLabel) : []),
    !hasPlayers && match.total_slots > 0 ? "용병 마감" : "",
    hasPlayers && !teamPrice && match.team_fee != null ? "상대팀 마감" : "",
  ].filter(Boolean);
  const address = match.address?.replace(/^(대한민국\s*)?(경기(도)?\s*)?/,"").trim();
  const street = address?.endsWith(match.title) ? address.slice(0,-match.title.length).trim() : address;
  const location = street?.startsWith(match.region_label.replace("(동탄)", "")) ? street :
    [match.region_label, street].filter(Boolean).join(" · ");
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
          <p><MapPin size={14} aria-hidden/><span>{location}
            {hasPosition && hasVenueCoordinates(match) && ` · 직선 ${formatDistanceValue(match.distanceKm)}`}</span>
          </p>
        </div>
        <div className={styles.specs}>
          <span data-sport={type}>{getSportLabel(type)}</span>
          <span>{specs.join(" · ")}</span>
        </div>
        <div className={styles.slot} data-last={!teamFirst && match.remaining_slots === 1} data-team={teamFirst}>
          {teamFirst ? "상대팀 모집" : `${match.remaining_slots}자리 남음`}
        </div>
        <div className={styles.fee}>
          {teamFirst ? teamPrice : playerPrice}
          <ArrowUpRight size={17} aria-hidden/>
        </div>
        {hasPlayers && (roles || teamPrice) && (
          <div className={styles.roles}>
            {teamFirst && <strong>용병 {match.remaining_slots}자리 남음 · {playerPrice}</strong>}
            {roles && <span>{roles}</span>}
            {teamPrice && !teamFirst && <strong>상대팀 1팀 모집 · {teamPrice}</strong>}
          </div>
        )}
      </article>
    </Link>
  );
}
