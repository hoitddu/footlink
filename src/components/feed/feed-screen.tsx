"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Bell, ChevronDown, List, LocateFixed, Map as MapIcon, Moon, Plus, RefreshCw, Search, X } from "lucide-react";

import { Wordmark } from "@/components/app/wordmark";
import { DateFilterBar } from "@/components/feed/date-filter-bar";
import { FeedEmpty } from "@/components/feed/feed-empty";
import { feedQuery } from "@/components/feed/feed-query";
import { MatchCard, MatchHighlights } from "@/components/feed/match-card";
import { MatchFeedback } from "@/components/feed/match-feedback";
import { trackBeta } from "@/lib/beta-events";
import { FEED_SPORT_OPTIONS, REGION_OPTIONS, getRegionLabel } from "@/lib/constants";
import { parseFeedContext } from "@/lib/context";
import { useDemoApp } from "@/lib/demo-state/provider";
import { getFeedMatches, getTimeRecommendation, inRecommendedTime } from "@/lib/feed";
import { kstDateId, KST_DAY_MS } from "@/lib/kst";
import type { FeedContext, FeedDataSource, FeedSort } from "@/lib/types";
import { DesktopFilters, MobileFilters, noOptions, optionLabels } from "@/components/feed/match-filters";
import styles from "./feed.module.css";

const sortOptions: Record<FeedSort, string> = {
  recommended: "추천순",
  time: "시작 임박순",
  fee: "참가비 낮은순",
  distance: "거리순",
  closing: "남은 자리 적은순",
};

const recruitmentOptions = [
  { value: "all", label: "모두" },
  { value: "solo", label: "용병" },
  { value: "friends", label: "친구와 2자리+" },
  { value: "team", label: "상대팀" },
] as const;

function RegionPicker({ context, change }: { context: FeedContext; change: (slug?: string) => void }) {
  return (
    <label className={styles.region}>
      {context.regionLabel}<ChevronDown size={18} aria-hidden />
      <select aria-label="경기 지역" value={context.regionSlug ?? ""}
        onChange={event => change(event.currentTarget.value || undefined)}>
        <option value="">전체 지역</option>
        {REGION_OPTIONS.map(region => <option key={region.slug} value={region.slug}>{region.label}</option>)}
      </select>
    </label>
  );
}

type FeedProps = { initialContext: FeedContext; initialReferenceNow: number };

const FeedMap = dynamic(() => import("./feed-map").then(module => module.FeedMap), {
  loading: () => <p role="status" className="py-6 text-center text-sm text-muted">경기장 위치를 확인하고 있어요.</p>,
});

function FeedScreenView({
  initialContext, initialReferenceNow, source, demo = false, ready = true, paging, retry,
}: FeedProps & { source: FeedDataSource; demo?: boolean; ready?: boolean; paging?: "loading"|"error"; retry?: ()=>void }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  // Back/forward may restore the original server props after a filter was applied
  // via replaceState. Use the current URL for filters and keep GPS in memory.
  const params = useSearchParams();
  const mapView = params?.get("view") === "map";
  const context = useMemo(() => params
    ? parseFeedContext(Object.fromEntries(params))
    : initialContext, [params, initialContext]);
  const [clock, setClock] = useState(initialReferenceNow);
  const now = Math.max(clock, initialReferenceNow);
  useEffect(() => {
    let lastUpdate = Date.now();
    function tick() {
      if (document.hidden) return;
      const current = Date.now();
      if (kstDateId(current) !== kstDateId(lastUpdate) || current - lastUpdate > 90_000) {
        startRefresh(() => router.refresh());
      }
      setClock(current);
      lastUpdate = current;
    }
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router]);
  const [position, setPosition] = useState<{ lat: number; lng: number }>();
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const [search, setSearch] = useState<string>();
  const keyword = search?.trim().toLowerCase();
  // Search stays in memory. Dates, map, recommendations and staged counts
  // use this same subset, including later pages as they arrive.
  const venues = useMemo(() => keyword ? {
    ...source, matches: source.matches.filter(match =>
      [match.title, match.address, getRegionLabel(match.region_slug)].join(" ").toLowerCase().includes(keyword)),
  } : source, [source, keyword]);
  const first = kstDateId(now);
  const last = kstDateId(now + 6 * KST_DAY_MS);
  const date = context.selectedDateFrom;
  const outsideWeek = Boolean(date && (date < first || date > last));
  const hasPosition = Boolean(position || (context.lat !== undefined && context.lng !== undefined));
  const team = context.mode === "team";
  const friends = context.groupSize === 2;
  const category = friends ? "friends" : context.mode ?? "all";
  const filters = { setting: context.setting, maxFee: context.maxFee, onlyLastSpot: context.onlyLastSpot,
    skillLevel: context.skillLevel, position: context.position };
  const active = optionLabels(filters);
  const filtered = Boolean(keyword) || active.length > 0 || category !== "all" || Boolean(context.regionSlug) ||
    Boolean(context.evening) || context.sport !== "all" || Boolean(date) || context.window !== "all";
  const distanceOrigin = context.regionSlug ? context.regionLabel.replace("(동탄)", "") + "시청" : "수원시청";
  const feeSortByUnit = context.sort === "fee" && category === "all";
  const items = useMemo(
    () => getFeedMatches(venues, { ...context, ...position }, context.sort, now),
    [venues, context, position, now],
  );
  const recommendation = context.sort === "recommended" && !date && context.window === "all" && !context.evening
    ? getTimeRecommendation(now) : undefined;
  const priority = recommendation && items.some(match => inRecommendedTime(match.start_at, recommendation));
  const counts = useMemo(() => {
    const week = getFeedMatches(venues, { ...context, window: "all", selectedDateFrom: undefined }, "time", now);
    const days = new Map<string, number>();
    for (const match of week) {
      const id = kstDateId(Date.parse(match.start_at));
      days.set(id, (days.get(id) ?? 0) + 1);
    }
    return days;
  }, [venues, context, now]);
  const available = date && !items.length
    ? [...counts.keys()].sort((a, b) => Math.abs(Date.parse(a) - Date.parse(date)) - Math.abs(Date.parse(b) - Date.parse(date)))[0]
    : undefined;
  const hasSupply = items.length > 0 || counts.size > 0 || (filtered && getFeedMatches(source, parseFeedContext({}), "time", now).length > 0);
  const query = feedQuery(context);
  const emptyReason = items.length ? undefined : hasSupply ? "filters" : "no_supply";
  const lastView = useRef("");
  useEffect(() => {
    const key = query + "|" + (emptyReason ?? "results");
    if (demo || (paging && emptyReason) || lastView.current === key) return;
    lastView.current = key;
    trackBeta(emptyReason ? "feed_empty" : "feed_ok", undefined, emptyReason);
  }, [demo, emptyReason, query, paging]);
  const [limit, setLimit] = useState(24);

  // replaceState updates location synchronously. A second action can arrive
  // before useSearchParams re-renders, so merge with the latest URL in handlers.
  function latestFilters() {
    const search = new URLSearchParams(window.location.search);
    return { values: parseFeedContext(Object.fromEntries(search)), map: search.get("view") === "map" };
  }

  function changeView(map: boolean, selected?: string) {
    window.history.replaceState(null, "", `/home?${feedQuery(latestFilters().values, map, selected)}`);
  }

  function apply(next: Partial<FeedContext>) {
    const { values, map } = latestFilters();
    const updated = { ...values, ...next };
    if (!demo && feedQuery(updated) !== feedQuery(values)) trackBeta("filter");
    setLimit(24);
    window.history.replaceState(null, "", `/home?${feedQuery(updated, map)}`);
  }

  function selectCategory(category: typeof recruitmentOptions[number]["value"]) {
    const toTeam = category === "team";
    apply({
      mode: category === "all" ? undefined : toTeam ? "team" : "solo",
      groupSize: category === "friends" ? 2 : 1,
      ...((toTeam || category === "friends") && { onlyLastSpot: false }),
      ...(toTeam && { maxFee: undefined, position: undefined }),
    });
  }

  function selectDate(id?: string, clearFilters = false) {
    if (clearFilters) setSearch(undefined);
    apply({
      ...(clearFilters && { ...noOptions, sport: "all" as const, evening: false, regionSlug: undefined,
        mode: undefined, groupSize: 1 }),
      window: "all",
      selectedDateFrom: id,
      selectedDateTo: id,
      selectedDateLabel: undefined,
    });
  }

  function toggleLocation() {
    if (hasPosition) {
      setPosition(undefined);
      apply({ lat: undefined, lng: undefined });
      return;
    }
    function fail() {
      setLocating(false);
      setLocationError(true);
    }
    setLocating(true);
    setLocationError(false);
    try {
      if (!navigator.geolocation) return fail();
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          setPosition({ lat: coords.latitude, lng: coords.longitude });
          setLocating(false);
        },
        fail,
        { timeout: 5000, maximumAge: 300000, enableHighAccuracy: false },
      );
    } catch {
      fail();
    }
  }

  return (
    <div className={styles.board}>
      <header className={styles.mobileBrand}>
        <Link href="/" aria-label="풋링크 첫 화면"><Wordmark /></Link>
        <Link href="/notifications" aria-label="알림 보기" className="fl-bell"><Bell size={21} /></Link>
        <Link href="/create" prefetch={false} className={styles.recruit}><Plus size={18} aria-hidden />모집</Link>
      </header>
      <h1 className="sr-only">경기 찾기</h1>
      {demo && <p className={styles.demo}>미리보기용 예시 경기입니다.</p>}

      <div className={styles.layout}>
        <DesktopFilters value={filters} change={apply} team={team} friends={friends} />
        <div className="min-w-0">
          {!mapView && search === undefined && context.sort === "recommended" && items.length > 0 &&
            <MatchHighlights key={query} items={items.slice(0, 3)} teamSearch={team} now={now} query={query} />}
          <div className={styles.panel}>
            <div className={styles.picker}>
              <div className={styles.toolbar}>
                <RegionPicker context={context} change={regionSlug => apply({ regionSlug })} />
                <button type="button" aria-label="경기 검색" aria-expanded={search !== undefined} className={styles.search}
                  onClick={() => setSearch(search === undefined ? "" : undefined)}>
                  {search === undefined ? <Search size={21} aria-hidden /> : <X size={21} aria-hidden />}
                </button>
                <DateFilterBar counts={counts} referenceNow={now} selected={date} onSelect={selectDate} />
                <div className={styles.viewSwitch} role="group" aria-label="경기 보기 방식">
                  <button type="button" aria-label="목록 보기" aria-pressed={!mapView} onClick={() => { if (mapView) changeView(false); }}>
                    <List size={17} aria-hidden />{mapView && <span>목록</span>}
                  </button>
                  <button type="button" aria-label="지도 보기" aria-pressed={mapView} onClick={() => { if (!mapView) changeView(true); }}>
                    <MapIcon size={17} aria-hidden />{!mapView && <span>지도</span>}
                  </button>
                </div>
                {search !== undefined &&
                  <input type="search" autoFocus className={styles.searchBox} value={search} maxLength={80}
                    aria-label="경기장 이름 또는 주소" placeholder={paging ? "불러온 경기에서 구장명·주소 검색" : "경기장 이름이나 주소 검색"}
                    onKeyDown={event => { if (event.key === "Escape") setSearch(undefined); }}
                    onChange={event => { setSearch(event.currentTarget.value); setLimit(24); }} />}
              </div>
              <div className={styles.controls}>
                <div role="group" aria-label="종목" className={styles.sports}>
                  {FEED_SPORT_OPTIONS.map(({ value, label }) => (
                    <button type="button" key={value} disabled={!ready} aria-pressed={context.sport === value}
                      onClick={() => apply({ sport: value })}>{label}</button>
                  ))}
                </div>
                <MobileFilters value={filters} change={apply} team={team} friends={friends}
                  count={draft => getFeedMatches(venues, { ...context, ...draft }, "time", now).length} />
              </div>
              <div className={styles.categories} role="group" aria-label="모집 유형">
                {recruitmentOptions.map(option => (
                  <button type="button" key={option.value} aria-pressed={category === option.value}
                    onClick={() => selectCategory(option.value)}>{option.label}</button>
                ))}
              </div>
            </div>
            <div className={styles.results}>
              <div className={styles.summary}>
                <p role="status" aria-live="polite">{paging && !items.length ? "경기 확인 중" : <>모집 중 <b>{items.length}</b>건{paging && " 이상"}</>}</p>
                <button type="button" disabled={refreshing} aria-label={refreshing ? "불러오는 중" : "새로고침"}
                  className={styles.refresh} onClick={() => startRefresh(() => router.refresh())}>
                  <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
                </button>
                <button type="button" className={styles.evening} aria-pressed={Boolean(context.evening)}
                  onClick={() => apply({ evening: !context.evening })}>
                  <Moon size={15} aria-hidden />18시 이후
                </button>
                <label className={styles.sort}>{team && context.sort === "fee" ? "팀비 낮은순" : sortOptions[context.sort]}<ChevronDown size={15} aria-hidden />
                  <select aria-label="경기 정렬" value={context.sort} onChange={(event) => apply({ sort: event.currentTarget.value as FeedSort })}>
                    {Object.entries(sortOptions).map(([key, label]) => <option key={key} value={key}>{team && key === "fee" ? "팀비 낮은순" : label}</option>)}
                  </select>
                </label>
              </div>
              {friends && <p className={styles.info}>2자리 이상 남은 경기예요. 친구와 각각 신청하고 확정받아 주세요.</p>}
              {team && <p className={styles.info}>상대팀을 찾는 경기예요. 팀 대표 한 명이 신청해 주세요.</p>}
              {active.length > 0 && <button type="button" className={styles.applied} onClick={() => apply(noOptions)}>
                {active.join(" · ")} <X size={15}/><span className="sr-only">상세 필터 해제</span>
              </button>}
              {feeSortByUnit && items.some(match => !match.remaining_slots) && items.some(match => match.remaining_slots > 0) &&
                <p className={styles.info}>1인 참가비 순으로 정렬하고, 상대팀만 구하는 경기는 그 아래에 팀비 순으로 표시해요.</p>}
              {priority && <p className={styles.info}>{recommendation.label} 경기와 곧 시작할 경기를 우선 추천해요.</p>}
              {context.sort === "distance" && (
                <div className="mb-3 rounded-xl bg-[#e8eeff] px-3 py-1.5 text-sm text-[#1d3fad]">
                  <div className="flex flex-wrap items-center justify-between gap-x-1">
                    <span>{hasPosition ? "내 위치" : distanceOrigin} 기준 · 직선거리순</span>
                    <button type="button" onClick={toggleLocation} disabled={locating} className="inline-flex min-h-11 items-center gap-1 font-bold">
                      <LocateFixed size={16} />{locating ? "확인 중" : hasPosition ? "위치 사용 끄기" : "내 위치 사용"}
                    </button>
                  </div>
                  {locationError && <p role="status" className="pb-2">위치를 확인하지 못해 {distanceOrigin} 기준으로 보여드려요.</p>}
                </div>
              )}
              {outsideWeek && <p className="mb-3 text-sm text-muted">오늘부터 7일 이내의 경기만 볼 수 있어요.</p>}
              <div aria-busy={refreshing} className="aria-busy:opacity-70">
                {mapView && items.length > 0 ? (
                  <FeedMap items={items} context={context} selected={params?.get("venue")}
                    onSelect={id => changeView(true, id)} hasPosition={hasPosition || context.sort === "distance"} />
                ) : items.length ? items.slice(0,limit).map(match => (
                  <MatchCard key={match.id} match={match} teamSearch={context.mode === "team"} showDate={!date} hasPosition={hasPosition || context.sort === "distance"}
                    detailHref={`/match/${match.id}?${query}`} />
                )) : paging ? null : (
                  <FeedEmpty regionSlug={context.regionSlug} mapView={mapView} filtered={filtered && hasSupply} onClear={() => selectDate(undefined, true)}
                    suggestion={available ? {
                      label: `${Number(available.slice(5, 7))}월 ${Number(available.slice(8))}일 경기 ${counts.get(available)}건 보기`,
                      select: () => selectDate(available),
                    } : undefined}
                  />
                )}
              </div>
              {paging && <div className="mt-3 text-center text-sm text-muted" role="status">
                {paging==="loading" ? "나머지 경기를 확인하고 있어요. 정렬과 날짜별 건수가 바뀔 수 있어요." :
                  <>일부 경기를 불러오지 못했어요. <button className="min-h-11 font-bold text-accent" onClick={retry}>나머지 다시 불러오기</button></>}
              </div>}
              {!mapView && items.length > limit && (
                <button type="button" className="mt-4 min-h-12 w-full rounded-2xl bg-white font-semibold text-accent"
                  onClick={() => setLimit(value => value + 24)}>
                  경기 더 보기 · {limit}/{items.length}
                </button>
              )}
            </div>
          </div>
          {hasSupply && <MatchFeedback demo={demo} />}
        </div>
      </div>
    </div>
  );
}

function DemoFeedScreen(props: FeedProps) {
  const { state, hydrated } = useDemoApp();
  return <FeedScreenView {...props} source={state} demo ready={hydrated} />;
}

function ProgressiveFeed({ source, ...props }: FeedProps & {source:FeedDataSource}) {
  const [current, setCurrent] = useState(source);
  const [failed, setFailed] = useState(false);
  const cursor = current.nextCursor;
  useEffect(()=>{
    if (!cursor || failed) return;
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),9000);
    let active=true;
    fetch("/api/feed-page?cursor="+encodeURIComponent(cursor), {cache:"no-store",signal:controller.signal})
      .then(async response=>{
        if (!response.ok) throw Error();
        const page = await response.json();
        if (!Array.isArray(page.matches) || page.nextCursor===cursor) throw Error();
        if (!active) return;
        setCurrent(prev=>{
          const byId = new Map(prev.matches.map(match=>[match.id,match]));
          for(const row of page.matches) byId.set(row.id,row);
          return {...prev,matches:[...byId.values()],nextCursor:page.nextCursor};
        });
      }).catch(()=>{ if(active) setFailed(true); }).finally(()=>clearTimeout(timeout));
    return ()=>{ active=false; clearTimeout(timeout); controller.abort(); };
  },[cursor,failed]);
  return <FeedScreenView {...props} source={current} paging={failed?"error":cursor?"loading":undefined}
    retry={()=>setFailed(false)} />;
}

export function FeedScreen({ source, ...props }: FeedProps & { source?: FeedDataSource }) {
  return source ? <ProgressiveFeed key={props.initialReferenceNow} {...props} source={source} /> : <DemoFeedScreen {...props} />;
}
