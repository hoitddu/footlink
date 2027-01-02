"use client";

import { useRef, useState } from "react";
import type { Venue } from "@/lib/favorite-venues";
import { matchesSearch, publicGroundStatus } from "@/lib/venue-identity";

const messages = {
  idle: "구장 정보 미확인 · 예약 내역과 실제 위치를 확인하세요.",
  busy: "네이버 지역 검색 결과를 대조하고 있어요.",
  found: "네이버 지역 검색의 구장명·주소·위치와 일치해요. 대관 여부는 별도입니다.",
  missing: "일치하는 구장을 찾지 못했어요. 구장과 예약 내역을 다시 확인하세요.",
  unavailable: "검색을 사용할 수 없어 구장 정보를 확인하지 못했어요.",
};

function CheckSearch({ venue, canSearch }: { venue: Venue; canSearch: boolean }) {
  const [state, setState] = useState<keyof typeof messages>("idle");
  const busy = useRef(false);
  async function compare() {
    if (busy.current) return;
    busy.current = true;
    setState("busy");
    try {
      const response = await fetch("/api/venues", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ kind:"search", query:venue.name }), signal: AbortSignal.timeout(9500),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!Array.isArray(data.places)) throw new Error();
      setState(matchesSearch(venue, data.places) ? "found" : "missing");
    } catch { setState("unavailable"); }
    finally { busy.current = false; }
  }
  return (
    <div className={"rounded-xl p-3 text-sm leading-5 " + (state === "found" ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-950")}>
      <p role="status">{messages[state]}</p>
      {canSearch && process.env.NEXT_PUBLIC_NAVER_SEARCH_ENABLED === "true" && state !== "found" && (
        <button type="button" disabled={state === "busy"} onClick={compare}
          className="min-h-11 text-left font-bold text-[#1946cc] underline">네이버에 구장명으로 조회해 대조하기</button>
      )}
    </div>
  );
}

// No externally sourced venue data, verification state or user location is stored.
export function VenueIdentity({ venue, canSearch }: { venue: Venue; canSearch: boolean }) {
  const status = publicGroundStatus(venue);
  if (status === "match") return (
    <p className="rounded-xl bg-emerald-50 p-3 text-sm leading-5 text-emerald-900">
      수원시 공공체육시설 목록과 구장명·주소·위치가 일치해요. 대관 여부는 별도입니다.
    </p>
  );
  if (status === "conflict") return <p role="alert" className="text-sm font-bold text-[#983311]">
    수원시 공공체육시설 정보와 주소 또는 위치가 달라요. 경기장 찾기에서 다시 선택하세요.
  </p>;
  return <CheckSearch key={JSON.stringify(venue)} venue={venue} canSearch={canSearch} />;
}
