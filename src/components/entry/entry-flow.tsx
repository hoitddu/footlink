"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowUpRight, Bell, CalendarDays, ChevronDown, ChevronRight, Map as MapIcon, MapPin,
  Plus, RotateCw, Search, Share2, UserRound, UsersRound,
} from "lucide-react";
import { Wordmark } from "@/components/app/wordmark";
import { isDemoDataSource } from "@/lib/app-config";
import { countDiscovery } from "@/lib/beta-events";
import { FEED_SPORT_OPTIONS, REGION_OPTIONS, getSportLabel } from "@/lib/constants";
import { buildContextQuery, parseFeedContext } from "@/lib/context";
import { kickoffLabel, matchSummary, type EntryTicket, type TicketMatch } from "@/lib/entry-ticket";
import { KST_DAY_MS, kstDateId, kstWeekday } from "@/lib/kst";
import { vacancyLabel } from "@/lib/recruitment";
import type { FeedSportFilter } from "@/lib/types";
import { InviteGuide } from "./invite-guide";
import { TryMatch } from "./try-match";
import { useTicket } from "./use-ticket";
import styles from "./entry.module.css";

type Mode = "play" | "host";
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];

function getDays(now: number) {
  return Array.from({ length: 7 }, (_, offset) => {
    const at = now + offset * KST_DAY_MS;
    const id = kstDateId(at);
    const m = Number(id.slice(5, 7));
    const d = Number(id.slice(-2));
    const week = weekdays[kstWeekday(at)];
    const relative = offset === 0 ? "오늘" : offset === 1 ? "내일" : "";
    return {
      id, offset, full: `${m}월 ${d}일 ${week}요일`,
      label: relative ? `${relative} · ${m}.${d}` : `${m}.${d} (${week})`,
    };
  });
}

function NextMatch({ match, now }: { match: TicketMatch; now: number }) {
  return (
    <Link href={"/match/" + encodeURIComponent(match.id)} prefetch={false} className={styles.match}
      aria-label="이 경기 보기">
      <div className={styles.time}>
        <time dateTime={match.start_at}>{kickoffLabel(match.start_at, now)}</time>
        <span data-last={match.remaining_slots === 1}>{vacancyLabel(match)}</span>
      </div>
      <div className={styles.details}>
        <h3>{match.title}</h3>
        <p>{getSportLabel(match.sport_type ?? "futsal")} · {matchSummary(match)}</p>
      </div>
      <ChevronRight size={21} aria-hidden />
    </Link>
  );
}

function Hosting({ restricted }: { restricted: boolean }) {
  return <>
    <ol className={styles.steps}>
      <li><CalendarDays size={18} aria-hidden />예약한 구장과 경기 일정 입력</li>
      <li><UsersRound size={18} aria-hidden />모집 인원과 참가비 설정</li>
      <li><Share2 size={18} aria-hidden />모집 글 공유와 참가 확정</li>
    </ol>
    <Link href={restricted ? "/account" : "/create"} className={styles.primary} prefetch={false}>
      {restricted ? "계정 상태 확인" : "모집 글 작성"}
    </Link>
  </>;
}

export function EntryFlow() {
  const { state, retry } = useTicket();
  const [mode, setMode] = useState<Mode>("play");
  const [tour, setTour] = useState<Mode | null>(null);
  const [visitor, setVisitor] = useState(false);
  const [regionSlug, setRegionSlug] = useState("");
  const [sport, setSport] = useState<FeedSportFilter>("all");
  const [date, setDate] = useState<string>();
  const demo = isDemoDataSource();
  const ticket: EntryTicket | undefined = typeof state === "string" ? undefined : demo && visitor
    ? { access: "guest", match: null, counts: [], invitesOpen: false, asOf: state.asOf }
    : state;
  const availability = ticket?.invitesOpen;
  useEffect(() => {
    if (typeof availability === "boolean") countDiscovery(availability ? "entry" : "closed");
  }, [availability]);

  const host = mode === "host";
  const restricted = ticket?.access === "suspended";
  const guest = ticket?.access === "guest";
  const days = ticket ? getDays(ticket.asOf) : [];
  const region = REGION_OPTIONS.find(item => item.slug === regionSlug)?.label;
  const rows = ticket?.counts;
  // Default to today only when there is supply. Never use the device's time or
  // interpret loading / incomplete results as an empty region.
  const today = rows?.some(row => kstDateId(Date.parse(row.start_at)) === days[0]?.id);
  const day = date === undefined && today ? days[0] : days.find(item => item.id === date);
  const filtered = rows?.filter(row =>
    (!regionSlug || row.region_slug === regionSlug) &&
    (sport === "all" || row.sport_type === sport) &&
    (!day || kstDateId(Date.parse(row.start_at)) === day.id));
  const count = ticket?.hasMore ? undefined : filtered?.length;
  const empty = ticket && !ticket.match && !ticket.hasMore && !rows?.length;
  const area = region ?? "경기 남부";
  const period = day?.offset === 0 ? "오늘의 경기" : day?.offset === 1 ? "내일 경기" : "모집 중인 경기";
  const query = buildContextQuery(parseFeedContext({ region: regionSlug, sport, date: day?.id }));
  const browse = "/home?" + query;
  const unfiltered = !region && sport === "all" && !day;
  const showTrial = empty && guest && unfiltered;
  const showCreate = empty && ticket.access === "member" && unfiltered;
  const fallback = !ticket || (empty && guest);
  const account = guest && !demo;

  return (
    <main className={styles.entry} data-invites-open={availability}>
      <header className={styles.head}>
        <div>
          <Wordmark />
          <Link href="/notifications" aria-label="알림 보기" prefetch={false}><Bell size={22} aria-hidden /></Link>
          <Link href={restricted ? "/account" : "/create"} className={styles.post} prefetch={false}
            aria-label={restricted ? "계정 상태 확인" : "용병 모집하기"}>
            {restricted ? "계정" : <><Plus size={18} aria-hidden />모집</>}
          </Link>
        </div>
      </header>

      <div className={styles.container}>
        <section className={styles.kickoff}>
          <div className={styles.lead} aria-live="polite" aria-busy={state === "loading"}>
            <div className={styles.location}>
              <MapPin size={17} aria-hidden />{host ? "경기 남부" : area}
              <span>{host ? "축구 · 풋살" : day?.full ?? "7일 전체"}</span>
              {demo && <b>예시</b>}
            </div>
            {host ? <>
              <h1>경기 <em>모집하기</em></h1>
              <p>{restricted ? "현재 참가 신청과 모집이 제한돼요." : "용병과 상대팀을 함께 모집할 수 있어요."}</p>
            </> : count !== undefined && !empty ? <>
              <h1>{period} <strong>{count}</strong></h1>
              {count > 0 ? <p>
                <span>용병 <b>{filtered?.reduce((sum, row) => sum + row.remaining_slots, 0)}자리</b></span>
                <span>상대팀 모집 <b>{filtered?.filter(row => row.team_remaining).length}건</b></span>
              </p> : <p>지역이나 날짜, 종목을 바꿔 보세요.</p>}
            </> : <>
              <h1>{area} <em>축구 · 풋살</em></h1>
              <p>{state === "loading" ? "모집 중인 경기를 확인하고 있어요." :
                state === "error" ? "경기를 불러오지 못했어요." :
                empty ? "7일 내 모집 중인 경기가 없어요." : "지역과 날짜별로 모집 경기를 확인하세요."}</p>
            </>}
          </div>

          <div className={styles.quick}>
            <div className={styles.tabs} role="group" aria-label="경기 메뉴">
              <button type="button" aria-pressed={!host} onClick={() => setMode("play")}><Search size={18} aria-hidden />경기 찾기</button>
              <button type="button" aria-pressed={host} onClick={() => setMode("host")}><Plus size={19} aria-hidden />모집하기</button>
            </div>
            {host ? <Hosting restricted={restricted} /> : <>
              <div className={styles.picks}>
                <label>
                  지역
                  <b><MapPin size={18} aria-hidden />{region ?? "전체 지역"}<ChevronDown size={15} aria-hidden /></b>
                  <select aria-label="경기 지역" value={regionSlug} onChange={e => setRegionSlug(e.currentTarget.value)}>
                    <option value="">전체 지역</option>
                    {REGION_OPTIONS.map(item => <option key={item.slug} value={item.slug}>{item.label}</option>)}
                  </select>
                </label>
                <label>
                  날짜
                  <b><CalendarDays size={17} aria-hidden />{day?.label ?? "7일 전체"}<ChevronDown size={15} aria-hidden /></b>
                  <select aria-label="경기 날짜" value={day?.id ?? ""} disabled={!ticket} onChange={e => setDate(e.currentTarget.value)}>
                    <option value="">7일 전체</option>
                    {days.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
              </div>
              <div className={styles.sports} role="group" aria-label="경기 종목">
                {FEED_SPORT_OPTIONS.map(({ value, label }) =>
                  <button type="button" key={value} aria-pressed={sport === value} onClick={() => setSport(value)}>{label}</button>)}
              </div>
              {showTrial ? <button className={styles.primary} onClick={() => setTour("play")} aria-haspopup="dialog">예시 경기 둘러보기</button> :
                state === "error" ? <button className={styles.primary} onClick={retry}>다시 불러오기<RotateCw size={18} aria-hidden /></button> :
                <Link className={styles.primary} href={showCreate ? "/create" : browse} prefetch={false}>
                  {showCreate ? "모집 글 작성" : count ? `경기 ${count}개 보기` : "경기 목록 보기"}
                </Link>}
            </>}
          </div>
        </section>

        <section className={styles.upcoming}>
          <div className={styles.sectionTitle}>
            <h2>{host ? "모집 안내" : ticket?.match ? "가장 빠른 경기" : empty ? guest ? "이용 미리보기" : "모집 안내" : "경기 일정"}</h2>
            <Link href="/home" aria-label={fallback ? "경기 찾기" : "전체 경기 보기"} prefetch={false}>
              {fallback ? "경기 찾기" : "전체 보기"}
            </Link>
          </div>
          {ticket?.match && !host ? <NextMatch match={ticket.match} now={ticket.asOf} /> :
            (empty || host) && <div className={styles.info}>
              <p>{restricted ? "계정 상태를 확인해 주세요." : host
                ? "예시 경기로 모집부터 참가 확정까지 연습해 보세요."
                : guest ? "신청도 모집도 직접 체험해 보세요" : "예약한 구장과 시간을 등록하고 용병과 상대팀을 모집하세요."}</p>
              {guest && !host && !showTrial && <button type="button" onClick={() => setTour("play")} aria-haspopup="dialog">예시 경기 둘러보기</button>}
              <button type="button" onClick={() => setTour("host")} aria-haspopup="dialog">모집 방법 보기<ChevronRight size={17} aria-hidden /></button>
            </div>}
        </section>

        <nav className={styles.links} aria-label="바로가기">
          <Link href={browse + "&view=map"} prefetch={false}><MapIcon size={18} aria-hidden />경기 지도</Link>
          <Link href={account ? "/account" : "/activity"} prefetch={false}><UserRound size={18} aria-hidden />{account ? "로그인" : "내 활동"}</Link>
          {demo && <button type="button" onClick={() => setVisitor(v => !v)}>{visitor ? "회원 시안" : "첫 방문자 시안"}</button>}
        </nav>
        <footer>
          {guest && <InviteGuide />}
          <Link href="/privacy" prefetch={false}>이용 규칙과 개인정보 처리 안내 <ArrowUpRight size={14} aria-hidden /></Link>
          {!demo && <Link href="/privacy#rights" prefetch={false}>문의하기</Link>}
        </footer>
      </div>
      <TryMatch initial={tour ?? "play"} open={tour !== null} onOpenChange={open => { if (!open) setTour(null); }} />
    </main>
  );
}
