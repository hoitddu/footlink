import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, MapPin, Sparkles } from "lucide-react";
import { trackBeta } from "@/lib/beta-events";
import { getMatchPositionLabel, getSkillLevelLabel, getSportLabel } from "@/lib/constants";
import { hasVenueCoordinates } from "@/lib/feed";
import { KST_DAY_MS, kstDateId } from "@/lib/kst";
import { getMatchFormatLabel } from "@/lib/match-format";
import { roleSummary } from "@/lib/recruitment";
import type { MatchWithMeta } from "@/lib/types";
import { formatDistanceValue, formatFee, formatTimeOnly, formatTimeRange } from "@/lib/utils";
import styles from "./feed.module.css";

const schedule = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short",
});

function feeLabel(fee: number) {
  return fee === 0 ? "무료" : formatFee(fee);
}

function sportLabel(match: MatchWithMeta) {
  const format = getMatchFormatLabel(match)?.replace(/vs?/, "대");
  return [format, getSportLabel(match.sport_type ?? "futsal")].filter(Boolean).join(" ");
}

function opening(match: MatchWithMeta, teamSearch: boolean) {
  const teamFirst = Boolean(match.team_remaining && match.team_fee != null && (!match.remaining_slots || teamSearch));
  return { teamFirst, label: teamFirst ? "상대팀 모집" : `${match.remaining_slots}자리 남음` };
}

export function MatchHighlights({ items, query, now, teamSearch }: {
  items: MatchWithMeta[];
  query: string;
  now: number;
  teamSearch: boolean;
}) {
  const [selected, setSelected] = useState(0);
  const index = selected < items.length ? selected : 0;
  const match = items[index];
  if (!match) return null;
  const date = kstDateId(Date.parse(match.start_at));
  const day = date === kstDateId(now) ? "오늘" : date === kstDateId(now + KST_DAY_MS) ? "내일" : schedule.format(new Date(match.start_at));
  return (
    <section className={styles.hero} aria-label="추천 경기">
      <Link href={`/match/${match.id}?${query}`} prefetch={false} onClick={() => { void trackBeta("card_click"); }}
        aria-live="polite" aria-atomic="true">
        <span className={styles.kicker}><Sparkles size={16} aria-hidden />{day} 추천 경기</span>
        <h2>{match.title}</h2>
        <p><time dateTime={match.start_at}>{formatTimeOnly(match.start_at)}</time> · {sportLabel(match)}
          <span> · {getSkillLevelLabel(match.skill_level)}</span>
        </p>
        <strong>{opening(match, teamSearch).label}</strong>
      </Link>
      {items.length > 1 && <div className={styles.dots}>
        {items.map((item, n) => (
          <button key={item.id} type="button" aria-label={`${n + 1}번째 추천 경기`}
            aria-pressed={index === n} onClick={() => setSelected(n)} />
        ))}
      </div>}
    </section>
  );
}

export function MatchCard({ match, detailHref, showDate, hasPosition, teamSearch = false }: {
  match: MatchWithMeta;
  detailHref: string;
  showDate: boolean;
  hasPosition: boolean;
  teamSearch?: boolean;
}) {
  const roles = roleSummary(match) || match.position_targets.map(getMatchPositionLabel).join(" · ");
  const hasPlayers = match.remaining_slots > 0;
  const teamPrice = match.team_fee != null && match.team_remaining ? "팀당 " + feeLabel(match.team_fee) : "";
  const { teamFirst, label } = opening(match, teamSearch);
  const playerPrice = (teamPrice ? "1인 " : "") + feeLabel(match.fee);
  const specs = [
    sportLabel(match), getSkillLevelLabel(match.skill_level),
    match.setting === "indoor" ? "실내" : match.setting === "outdoor" ? "실외" : "",
    !hasPlayers && match.total_slots > 0 ? "용병 마감" : "",
    hasPlayers && !teamPrice && match.team_fee != null ? "상대팀 마감" : "",
  ].filter(Boolean);
  const address = match.address?.replace(/^(대한민국\s*)?(경기(도)?\s*)?/,"").trim();
  const street = address?.endsWith(match.title) ? address.slice(0,-match.title.length).trim() : address;
  const location = street?.startsWith(match.region_label.replace("(동탄)", "")) ? street :
    [match.region_label, street].filter(Boolean).join(" · ");
  const [start, end] = formatTimeRange(match.start_at, match.duration_minutes).split(" – ");
  const duration = match.duration_minutes % 60 ? `${match.duration_minutes}분` : `${match.duration_minutes / 60}시간`;
  return (
    <Link href={detailHref} onClick={() => { void trackBeta("card_click"); }} prefetch={false} className={styles.gameLink}>
      <article className={styles.game}>
        <time dateTime={match.start_at}>
          {showDate && <small>{schedule.format(new Date(match.start_at)).replaceAll(" ", "").replace(".(", "(")}</small>}
          <strong>{start}</strong><span>– {end}</span>
          <span>{duration}</span>
        </time>
        <div className={styles.venue}>
          <h2>{match.title}<ArrowUpRight size={18} aria-hidden /></h2>
          <p>{specs.join(" · ")}</p>
          <p><MapPin size={14} aria-hidden/><span>{location}
            {hasPosition && hasVenueCoordinates(match) && ` · 직선 ${formatDistanceValue(match.distanceKm)}`}</span>
          </p>
          <div className={styles.pricing}>
            <span className={styles.slot} data-last={!teamFirst && match.remaining_slots === 1} data-team={teamFirst}>
              {label}
            </span>
            {hasPlayers && !teamFirst && roles}
            <strong data-free={(teamFirst ? match.team_fee : match.fee) === 0}>{teamFirst ? teamPrice : playerPrice}</strong>
          </div>
          {hasPlayers && teamPrice && (
            <p className={styles.roles}>
              {teamFirst ? [`용병 ${match.remaining_slots}자리 남음`, roles, playerPrice].filter(Boolean).join(" · ")
                : `상대팀 1팀 모집 · ${teamPrice}`}
            </p>
          )}
        </div>
      </article>
    </Link>
  );
}
