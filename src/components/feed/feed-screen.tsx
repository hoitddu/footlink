"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Bell, ChevronDown, LocateFixed, MapPin, RefreshCw } from "lucide-react";

import { Wordmark } from "@/components/app/wordmark";
import { DateFilterBar } from "@/components/feed/date-filter-bar";
import { FeedEmpty } from "@/components/feed/feed-empty";
import { MatchCard } from "@/components/feed/match-card";
import { FEED_SPORT_OPTIONS } from "@/lib/constants";
import { buildContextQuery } from "@/lib/context";
import { useDemoApp } from "@/lib/demo-state/provider";
import { getFeedMatches } from "@/lib/feed";
import { kstDateId, KST_DAY_MS } from "@/lib/kst";
import type { FeedContext, FeedDataSource, FeedSort } from "@/lib/types";
import { cn } from "@/lib/utils";

const sortOptions: Record<FeedSort, string> = {
  recommended: "추천순",
  time: "시작 임박순",
  fee: "참가비 낮은순",
  distance: "이동시간순",
  closing: "남은 자리 적은순",
};

type FeedProps = { initialContext: FeedContext; initialReferenceNow: number };

function publicQuery(context: FeedContext) {
  // GPS stays in this view. Never copy coordinates to browser history or shared match links.
  return buildContextQuery({ ...context, lat: undefined, lng: undefined });
}

function FeedScreenView({
  initialContext, initialReferenceNow: now, source, demo = false,
}: FeedProps & { source: FeedDataSource; demo?: boolean }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [context, setContext] = useState(initialContext);
  const [position, setPosition] = useState<{ lat: number; lng: number }>();
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const first = kstDateId(now);
  const last = kstDateId(now + 6 * KST_DAY_MS);
  const date = context.selectedDateFrom;
  const outsideWeek = Boolean(date && (date < first || date > last));
  const hasPosition = Boolean(position || (context.lat !== undefined && context.lng !== undefined));
  const filtered = context.sport !== "all" || Boolean(date) || context.window !== "all";
  const items = useMemo(
    () => getFeedMatches(source, { ...context, ...position }, context.sort, now),
    [source, context, position, now],
  );
  const query = publicQuery(context);

  function apply(next: Partial<FeedContext>) {
    const updated = { ...context, ...next };
    setContext(updated);
    window.history.replaceState(null, "", `/home?${publicQuery(updated)}`);
  }

  function selectDate(id?: string, clearSport = false) {
    apply({
      sport: clearSport ? "all" : context.sport,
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
    <div>
      <header className="flex min-h-12 items-center justify-between gap-2 text-[#092e27]">
        <Link href="/" aria-label="풋링크 첫 화면" className="inline-flex min-h-11 items-center"><Wordmark /></Link>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1 text-sm font-semibold"><MapPin size={16} />수원</span>
          <Link href="/notifications" aria-label="알림 보기" className="grid size-11 place-items-center rounded-full bg-white"><Bell size={21} /></Link>
        </div>
      </header>

      <div className="mt-4 flex items-center justify-between">
        <h1 className="text-[28px] font-extrabold tracking-[-.045em] text-[#092e27]">경기 찾기</h1>
        <button type="button" disabled={refreshing} onClick={() => startRefresh(() => router.refresh())}
          className="inline-flex min-h-11 items-center gap-1.5 px-1 text-sm font-semibold text-[#50635d]">
          <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
          {refreshing ? "불러오는 중" : "새로고침"}
        </button>
      </div>
      {demo && <p className="text-sm font-medium text-[#50635d]">미리보기용 예시 경기입니다.</p>}

      <div className="sticky top-0 z-20 -mx-4 border-b border-[#e0e7e3] bg-background px-4 pt-3 pb-3">
        <div role="group" aria-label="종목" className="mb-3 grid grid-cols-3 gap-1 rounded-2xl bg-[#e5ece8] p-1">
          {FEED_SPORT_OPTIONS.map(({ value, label }) => (
            <button
              key={value} type="button" aria-pressed={context.sport === value}
              onClick={() => apply({ sport: value })}
              className="min-h-11 rounded-xl font-bold text-[#50635d] transition aria-pressed:bg-white aria-pressed:text-[#092e27] aria-pressed:shadow-sm"
            >{label}</button>
          ))}
        </div>
        <DateFilterBar referenceNow={now} selected={date} onSelect={selectDate} />
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <p role="status" className="font-bold text-[#092e27]">모집 중 {items.length}건</p>
        <div className="relative flex min-h-11 items-center">
          <select
            aria-label="경기 정렬" value={context.sort}
            onChange={(event) => apply({ sort: event.currentTarget.value as FeedSort })}
            className="min-h-11 appearance-none bg-transparent pr-5 text-right text-[15px] font-semibold text-[#42584e]"
          >
            {Object.entries(sortOptions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <ChevronDown size={16} className="pointer-events-none absolute right-0" />
        </div>
      </div>
      {context.sort === "distance" && (
        <div className="mb-3 rounded-2xl bg-[#e6efea] px-3 py-1.5 text-sm text-[#204c3e]">
          <div className="flex flex-wrap items-center justify-between gap-x-1">
            <span>{hasPosition ? "내 위치" : "수원시청"} 기준 · 예상 이동시간순</span>
            <button type="button" onClick={toggleLocation} disabled={locating} className="inline-flex min-h-11 items-center gap-1 font-bold">
              <LocateFixed size={16} />{locating ? "확인 중" : hasPosition ? "위치 사용 끄기" : "내 위치 사용"}
            </button>
          </div>
          {locationError && <p role="status" className="pb-2">위치를 확인하지 못해 수원시청 기준으로 보여드려요.</p>}
        </div>
      )}
      {outsideWeek && <p className="mb-3 text-sm text-[#50635d]">오늘부터 7일 이내의 경기만 볼 수 있어요.</p>}
      <div aria-busy={refreshing} className={cn("mt-1 space-y-3", refreshing && "opacity-70")}>
        {items.length ? items.map((match) => (
          <MatchCard key={match.id} match={match} showDate={!date} hasPosition={hasPosition} detailHref={`/match/${match.id}?${query}`} />
        )) : (
          <FeedEmpty filtered={filtered} onClear={() => selectDate(undefined, true)} />
        )}
      </div>
    </div>
  );
}

function DemoFeedScreen(props: FeedProps) {
  const { state } = useDemoApp();
  return <FeedScreenView {...props} source={state} demo />;
}

export function FeedScreen({ source, ...props }: FeedProps & { source?: FeedDataSource }) {
  return source ? <FeedScreenView {...props} source={source} /> : <DemoFeedScreen {...props} />;
}
