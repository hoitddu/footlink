"use client";

import { useMemo } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

import { feedQuery } from "@/components/feed/feed-query";
import { MatchCard } from "@/components/feed/match-card";
import { NaverDirections } from "@/components/maps/naver-directions";
import { NaverMap } from "@/components/maps/naver-map";
import { isMappableCoordinate } from "@/lib/naver-map-links";
import type { FeedContext, MatchWithMeta } from "@/lib/types";

// Group on the full filtered result, before the list's 24-card display limit.
// Legacy entries with a placeholder coordinate must never share a map pin.
function groupLocations(items: MatchWithMeta[]) {
  const mapped = new Map<string, MatchWithMeta[]>();
  const unmapped: MatchWithMeta[][] = [];
  for (const match of items) {
    if (!isMappableCoordinate(match.lat, match.lng)) {
      unmapped.push([match]);
      continue;
    }
    const key = `${match.lat},${match.lng}`;
    const existing = mapped.get(key);
    if (existing) existing.push(match);
    else mapped.set(key, [match]);
  }
  const locations = Array.from(mapped.values());
  const points = locations.map(games => {
    const { id, lat, lng, title } = games[0];
    return { id, lat, lng, label: `${title} · ${games.length}경기` };
  });
  return { groups: [...locations, ...unmapped], points };
}

const stepClass = "grid size-11 shrink-0 place-items-center rounded-xl border border-border text-[#243047] hover:bg-accent-soft";

export function FeedMap({ items, context, selected, onSelect, hasPosition }: {
  items: MatchWithMeta[];
  context: FeedContext;
  selected?: string | null;
  onSelect: (id: string) => void;
  hasPosition: boolean;
}) {
  const { groups, points } = useMemo(() => groupLocations(items), [items]);
  const index = Math.max(0, groups.findIndex(group => group.some(game => game.id === selected)));
  const games = groups[index];
  if (!games) return null;
  const place = games[0];
  const mapped = index < points.length;
  const query = feedQuery(context, true, place.id);
  const mapRegion = items.every(match => match.region_slug === place.region_slug)
    ? place.region_label : "전체 지역";

  function step(amount: number) {
    onSelect(groups[(index + amount + groups.length) % groups.length][0].id);
  }

  return (
    <section aria-label="경기장별 모집 경기" className="space-y-3">
      <div className="surface-card space-y-3 rounded-[18px] p-3 sm:p-4">
        {points.length > 0 && (
          <NaverMap points={points} selectedId={mapped ? place.id : undefined} onSelect={onSelect}
            className="h-[clamp(210px,36dvh,390px)]" label={`${mapRegion} 모집 경기 지도`} />
        )}
        <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-bold text-muted">
          <p>경기장 <span className="tabular-nums text-accent">{index + 1}</span> / {groups.length}</p>
          {groups.length > points.length && <p className="font-medium">위치 미확인 {groups.length - points.length}건 포함</p>}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {groups.length > 1 && <button type="button" className={stepClass} aria-label="이전 경기장" onClick={() => step(-1)}>
            <ChevronLeft size={19} aria-hidden />
          </button>}
          <div className="relative min-w-0 flex-1">
            <select aria-label="경기장 선택" value={place.id} onChange={e => onSelect(e.currentTarget.value)}
              className="min-h-11 w-full appearance-none truncate rounded-xl bg-[#eef2fe] py-2 pr-8 pl-3 text-base font-bold text-[#1c3fb6]">
              {groups.map(([first, ...rest], i) => (
                <option key={first.id} value={first.id}>
                  {i + 1}. {first.title}{rest.length > 0 && ` 외 ${rest.length}경기`}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-accent" size={17} aria-hidden />
          </div>
          {groups.length > 1 && <button type="button" className={stepClass} aria-label="다음 경기장" onClick={() => step(1)}>
            <ChevronRight size={19} aria-hidden />
          </button>}
        </div>
        <p aria-live="polite" aria-atomic="true" className="text-sm text-muted">
          <span className="sr-only">{place.title} 선택됨. </span>
          <strong className="text-foreground">{mapped ? "이 위치" : "이 주소"}에서 {games.length}경기 모집 중</strong>
          <span className="mt-0.5 block">{place.address}</span>
        </p>
        <NaverDirections key={place.id} name={place.title} address={place.address} lat={place.lat} lng={place.lng} />
      </div>
      {games.map(match => (
        <MatchCard key={match.id} match={match} teamSearch={context.mode === "team"} showDate hasPosition={hasPosition}
          detailHref={`/match/${match.id}?${query}`} />
      ))}
    </section>
  );
}
