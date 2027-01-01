"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { Bookmark, BookmarkCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAppDataSource } from "@/lib/app-config";
import { cleanVenue, FAVORITE_LIMIT, readFavorites, venueKey, type Venue } from "@/lib/favorite-venues";

const changed = "footlink:favorite-venues";
function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(changed, notify);
  };
}

function snapshot(key: string | null) {
  try {
    return key ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function useFavoriteVenues(profileId: string | null) {
  const key = profileId ? `footlink.venues.v1:${getAppDataSource()}:${profileId}` : null;
  const raw = useSyncExternalStore(subscribe, () => snapshot(key), () => null);
  const venues = useMemo(() => readFavorites(raw), [raw]);
  const [failure, setFailure] = useState("");

  function update(input: Venue, add: boolean) {
    const venue = cleanVenue(input);
    if (!key || !venue) return false;
    try {
      const next = readFavorites(window.localStorage.getItem(key))
        .filter(item => venueKey(item) !== venueKey(venue));
      if (add && next.length >= FAVORITE_LIMIT) {
        setFailure("최대 20곳까지 저장할 수 있어요. 기존 구장을 먼저 해제해 주세요.");
        return false;
      }
      if (add) next.unshift(venue);
      if (next.length) window.localStorage.setItem(key, JSON.stringify(next));
      else window.localStorage.removeItem(key);
      window.dispatchEvent(new Event(changed));
      setFailure("");
      return true;
    } catch {
      setFailure("이 브라우저에 저장할 수 없어요. 사이트 저장 공간을 확인해 주세요.");
      return false;
    }
  }
  return { venues, failure, add: (v: Venue) => update(v, true), remove: (v: Venue) => update(v, false) };
}

type FavoriteProps = { venue: Venue; profileId: string | null };

export function FavoriteVenue({ venue, profileId }: FavoriteProps) {
  const { venues, add, remove, failure } = useFavoriteVenues(profileId);
  if (!profileId || !cleanVenue(venue)) return null;
  const saved = venues.some(v => venueKey(v) === venueKey(venue));
  const Icon = saved ? BookmarkCheck : Bookmark;
  return (
    <div className="min-w-0">
      <Button type="button" size="sm" className="w-full gap-1.5" variant={saved ? "subtle" : "secondary"}
        aria-pressed={saved} onClick={() => saved ? remove(venue) : add(venue)}>
        <Icon size={17} aria-hidden className="shrink-0" />
        {saved ? "즐겨찾기 해제" : "구장 즐겨찾기"}
      </Button>
      <p role="status" className="mt-1 text-center text-xs leading-5 text-[#52617b]">
        {failure || (saved ? "이 브라우저에 저장했어요." : "이 브라우저에서만 저장돼요.")}
      </p>
    </div>
  );
}

export function FavoriteList({ profileId }: { profileId: string | null }) {
  const { venues, failure, remove } = useFavoriteVenues(profileId);
  if (!venues.length) return null;
  return (
    <details className="surface-card min-w-0 px-4 py-3 text-sm">
      <summary className="cursor-pointer py-2 text-base font-bold">즐겨찾는 구장 {venues.length}곳</summary>
      <p className="pb-2 text-[#52617b]">이 브라우저에서만 보여요. 용병 모집 시 다시 선택할 수 있어요.</p>
      <ul className="divide-y divide-[#e9edf5]">
        {venues.map(v => (
          <li className="flex items-center gap-2 py-2" key={venueKey(v)}>
            <div className="min-w-0 flex-1 wrap-anywhere">
              <strong>{v.name}</strong>
              <div className="mt-1 text-xs text-[#52617b]">{v.address}</div>
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label={v.name + " 즐겨찾기 해제"} onClick={() => remove(v)}>
              <X size={18} aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      {failure && <p role="status">{failure}</p>}
    </details>
  );
}
