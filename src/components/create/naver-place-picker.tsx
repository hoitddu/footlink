"use client";

import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { ArrowUpRight, Bookmark, Check, ChevronRight, LoaderCircle, MapPin, Search, X } from "lucide-react";

import { useFavoriteVenues } from "@/components/maps/favorite-venue";
import { NaverMap } from "@/components/maps/naver-map";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cleanVenue, venueKey, type Venue } from "@/lib/favorite-venues";
import { isMappableCoordinate } from "@/lib/naver-map-links";
import { regionForAddress, SERVICE_CITIES } from "@/lib/venue-regions";
import { naverMapEnabled as mapsEnabled } from "@/lib/naver-map-sdk";
import { publicGrounds, publicGroundStatus } from "@/lib/venue-identity";
import { containsContact } from "@/lib/public-text";

type Result = Venue & { id: string; category?: string; link?: string; roadAddress?: string };
type Lookup = "search" | "address";
const searchEnabled = process.env.NEXT_PUBLIC_NAVER_SEARCH_ENABLED === "true";

function coordinate(value: string) {
  return /^\d{1,3}(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
}

function venueError(venue: Venue) {
  if (!venue.name || !venue.address) return "경기장 이름과 주소를 모두 입력해 주세요.";
  if (!regionForAddress(venue.address)) return `${SERVICE_CITIES} 중 시 이름부터 주소를 입력해 주세요.`;
  if (containsContact(venue.name) || containsContact(venue.address)) {
    return "경기장 이름과 주소를 확인해 주세요. 연락처나 링크는 입력할 수 없어요.";
  }
  if (!isMappableCoordinate(venue.lat, venue.lng)) {
    return mapsEnabled
      ? "지도에서 경기장 위치를 찍거나 실제 위도와 경도를 입력해 주세요."
      : "경기장의 정확한 위도와 경도를 입력해 주세요.";
  }
  if (!cleanVenue(venue)) return "주소에 입력한 지역과 경기장 좌표가 맞는지 확인해 주세요.";
  return "";
}

function SavedVenues({ profileId, choose }: { profileId: string | null; choose: (v: Venue) => void }) {
  const { venues, remove, failure } = useFavoriteVenues(profileId);
  if (!venues.length) return null;
  return (
    <section aria-label="즐겨찾는 경기장" className="mt-4 rounded-2xl bg-[#f3f6ff] px-3 py-2">
      <h3 className="flex items-center gap-1.5 py-1 text-sm font-bold text-[#2047d8]">
        <Bookmark aria-hidden className="size-4" />즐겨찾는 경기장
      </h3>
      <div className="max-h-40 divide-y divide-[#dae2f6] overflow-y-auto">
        {venues.map((v) => (
          <div key={venueKey(v)} className="flex items-center gap-2">
            <button type="button" onClick={() => choose(v)} className="min-h-11 min-w-0 flex-1 py-2 text-left wrap-anywhere">
              <span className="block font-bold">{v.name}</span>
              <span className="block text-sm text-[#556277]">{v.address}</span>
            </button>
            <Button type="button" variant="ghost" size="icon" aria-label={v.name + " 즐겨찾기 삭제"} onClick={() => remove(v)}>
              <X aria-hidden className="size-4" />
            </Button>
          </div>
        ))}
      </div>
      {failure && <p role="alert" className="text-sm text-[#923415]">{failure}</p>}
    </section>
  );
}

export function NaverPlacePicker({
  initialVenue, profileId, onOpenChange, onSelectPlace,
}: {
  initialVenue: Venue | null;
  profileId: string | null;
  onOpenChange: (open: boolean) => void;
  onSelectPlace: (place: Venue) => void;
}) {
  const [name, setName] = useState(initialVenue?.name ?? "");
  const [address, setAddress] = useState(initialVenue?.address ?? "");
  const [latitude, setLatitude] = useState(initialVenue?.lat.toString() ?? "");
  const [longitude, setLongitude] = useState(initialVenue?.lng.toString() ?? "");
  const [linkedAddress, setLinkedAddress] = useState(Boolean(initialVenue));
  const [lookup, setLookup] = useState<Lookup>();
  const [results, setResults] = useState<Result[]>([]);
  const [preview, setPreview] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const mapRegion = useRef<HTMLDivElement>(null);
  const venue = { name: name.trim(), address: address.trim(), lat: coordinate(latitude), lng: coordinate(longitude) };
  const point = preview ?? (isMappableCoordinate(venue.lat, venue.lng) ? venue : null);
  const query = venue.address || venue.name || "풋살장";
  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, []);

  function resetLookup() {
    request.current?.abort();
    request.current = null;
    setLookup(undefined);
    setResults([]);
    setBusy(false);
    setPreview(null);
    setMessage("");
    setError("");
  }

  async function find(kind: Lookup) {
    const term = kind === "search" ? venue.name : venue.address;
    resetLookup();
    setLookup(kind);
    if (!term || containsContact(term)) {
      setMessage("연락처나 링크가 없는 경기장 이름 또는 주소를 입력해 주세요.");
      return;
    }
    if (kind === "address" && !regionForAddress(term)) {
      setMessage("지원 지역의 시 이름부터 주소를 입력해 주세요.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch("/api/venues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, query: term }),
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await response.json();
      if (request.current !== controller) return;
      if (!response.ok || !Array.isArray(data.places)) {
        setMessage(typeof data.error === "string" ? data.error : "검색이 어려워요. 직접 입력해 주세요.");
      } else if (data.places.length === 0) {
        setMessage("지원 지역에서 찾지 못했어요. 시 이름과 도로명, 건물번호를 확인해 주세요.");
      } else {
        setResults(data.places);
      }
    } catch {
      if (request.current === controller) setMessage("검색에 연결할 수 없어요. 다시 시도하거나 직접 입력해 주세요.");
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  function pickPin(lat: number, lng: number, fromAddress = false) {
    resetLookup();
    setLinkedAddress(fromAddress);
    if (!isMappableCoordinate(lat, lng)) {
      setLatitude("");
      setLongitude("");
      setError("지원 지역 안에서 경기장의 실제 위치를 다시 선택해 주세요.");
      return;
    }
    setLatitude(lat.toString());
    setLongitude(lng.toString());
  }

  function pastePoint(event: ClipboardEvent<HTMLInputElement>) {
    // Handle an explicit pair without any clipboard permission or network request.
    // A single coordinate follows the native paste path.
    const parts = event.clipboardData.getData("text/plain").trim().match(/^(\d{2,3}(?:\.\d+)?)\s*[,，]\s*(\d{2,3}(?:\.\d+)?)$/);
    if (!parts) return;
    event.preventDefault();
    const a = Number(parts[1]), b = Number(parts[2]);
    if (a > 90 && b < 90) pickPin(b, a);
    else pickPin(a, b);
  }

  function chooseResult(place: Result) {
    if (!isMappableCoordinate(place.lat, place.lng)) {
      setMessage("지원 지역 안에 있는 구장을 선택해 주세요.");
      return;
    }
    setMessage("");
    if (lookup === "address") {
      setAddress(place.roadAddress || place.address);
      pickPin(place.lat, place.lng, true);
    } else {
      // Local search results are transient references. Only a host-placed pin,
      // a geocoded address or explicit coordinates can enter a listing.
      setPreview(place);
      setLinkedAddress(false);
      setLatitude("");
      setLongitude("");
      setError("");
    }
    mapRegion.current?.scrollIntoView({ block: "nearest" });
  }

  function choose(value: Venue) {
    const problem = venueError(value);
    if (problem) return setError(problem);
    if (publicGroundStatus(value) === "conflict") return setError("수원시 공공구장 목록에서 구장을 다시 선택해 주세요. 주소와 위치가 달라요.");
    onSelectPlace(value);
    onOpenChange(false);
  }

  function field(kind: Lookup) {
    const searching = kind === "search";
    const enabled = searching ? searchEnabled : mapsEnabled;
    const value = searching ? name : address;
    const label = searching ? "경기장 이름" : "경기장 주소";
    const pending = busy && lookup === kind;
    return (
      <div className="space-y-2">
        <label className="block text-sm font-bold" htmlFor={"venue-" + kind}>{label}</label>
        <div className="flex items-center gap-2">
          <Input
            id={"venue-" + kind}
            value={value}
            maxLength={searching ? 120 : 255}
            autoComplete="off"
            placeholder={searching ? "구장명 또는 코트명" : "시 이름, 도로명과 건물번호"}
            onChange={(event) => {
              if (searching) setName(event.target.value);
              else {
                if (linkedAddress) {
                  setLatitude("");
                  setLongitude("");
                  setLinkedAddress(false);
                }
                setAddress(event.target.value);
              }
              if (lookup === kind) resetLookup();
              setError("");
            }}
            onKeyDown={(event) => {
              if (enabled && event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!pending) void find(kind);
              }
            }}
          />
          {enabled && (
            <Button type="button" variant="subtle" size="sm" className="min-h-12 shrink-0 gap-1"
              onClick={() => find(kind)} disabled={pending || !value.trim()}>
              {pending ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Search aria-hidden className="size-4" />}
              {searching ? "구장 검색" : "주소로 찾기"}
            </Button>
          )}
        </div>
        {lookup === kind && (
          <div aria-live="polite" className="text-sm">
            {pending ? "검색 중이에요." : message}
            {results.length > 0 && (
              <div className="rounded-xl border border-[#dce3ef] px-3">
                {searching ? (
                  <a className="flex min-h-11 items-center gap-1 font-bold text-[#067443]"
                    target="_blank" rel="noopener noreferrer"
                    href={"https://search.naver.com/search.naver?query=" + encodeURIComponent(venue.name)}>
                    NAVER 지역 검색 결과 <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                ) : <p className="py-2 font-bold">경기장 주소를 선택해 주세요.</p>}
                <ul className="max-h-52 divide-y divide-[#e4e8f0] overflow-y-auto">
                  {results.map((place) => (
                    <li key={place.id} className="flex items-center gap-1 py-1">
                      <button type="button"
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg py-2 text-left wrap-anywhere hover:bg-[#f3f6ff] disabled:cursor-text"
                        disabled={searching && !mapsEnabled}
                        aria-pressed={searching && mapsEnabled ? preview?.id === place.id : undefined}
                        onClick={() => chooseResult(place)}>
                        <span className="min-w-0 flex-1">
                          {searching && <span className="block font-bold">{place.name} <span className="text-xs font-medium text-[#556277]">{place.category}</span></span>}
                          <span className="block">{place.roadAddress || place.address}</span>
                          {place.roadAddress && place.address !== place.roadAddress && <span className="block text-xs text-[#556277]">{place.address}</span>}
                        </span>
                        {!searching || mapsEnabled ? <ChevronRight aria-hidden className="size-4 shrink-0" /> : null}
                      </button>
                      {searching && place.link?.startsWith("https://") && (
                        <a className="grid size-11 place-items-center text-[#244ff1]" target="_blank" rel="noopener noreferrer"
                          aria-label={place.name + " 원문 보기"} href={place.link}><ArrowUpRight aria-hidden className="size-4" /></a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {searching && results.length > 0 && (
              <p className="mt-2 text-[#556277]">
                {mapsEnabled && "검색 결과를 누르면 지도에서 미리 볼 수 있어요. "}예약 내역에 적힌 주소를 직접 입력해 주세요.
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetTitle className="flex items-center gap-2 text-[23px] font-extrabold tracking-tight">
          <MapPin aria-hidden className="size-5 text-[#244ff1]" />경기장 찾기
        </SheetTitle>
        <SheetDescription className="mt-1 text-sm leading-6 text-[#556277]">
          {SERVICE_CITIES}의 구장을 선택할 수 있어요. 구장 이름과 주소는 공개돼요.
          {(searchEnabled || mapsEnabled) && " 검색할 때 입력한 검색어는 네이버에 전달돼요."}
        </SheetDescription>
        <details className="my-3 rounded-xl bg-[#f3f6fb] px-3 text-sm">
          <summary className="flex min-h-12 cursor-pointer items-center justify-between font-bold text-[#2148ca]">
            수원시 공공구장 {publicGrounds.length}곳에서 선택 <ChevronRight aria-hidden size={18} />
          </summary>
          <p className="pb-2 text-muted">수원시 공공체육시설 현황 · 2026. 3. 20. 기준</p>
          <ul className="max-h-64 divide-y divide-[#dce3ef] overflow-y-auto">
            {publicGrounds.map(({name, address, roadAddress, lat, lng}) => (
              <li key={name}>
                <button type="button" className="min-h-12 w-full py-2 text-left"
                  onClick={() => choose({ name, address:roadAddress || address, lat, lng })}>
                  <strong className="block">{name}</strong>{roadAddress || address}
                </button>
              </li>
            ))}
          </ul>
        </details>
        <SavedVenues profileId={profileId} choose={choose} />
        <div className="mt-4 space-y-4">
          {searchEnabled && <p className="rounded-xl bg-[#edf2ff] p-3 text-sm leading-5">
            구장명 검색은 위치 참고용이에요. {mapsEnabled
              ? "예약 주소를 입력한 뒤 ‘주소로 찾기’를 누르거나 지도에서 직접 선택하세요."
              : "예약 주소와 위치를 직접 입력하세요."}
          </p>}
          {field("search")}
          {preview && <p className="text-sm leading-5 text-[#556277] wrap-anywhere">
            참고 주소 · {preview.roadAddress || preview.address}<br />
            예약 내역과 비교한 뒤 아래에 직접 적어 주세요.
          </p>}
          {field("address")}
          {mapsEnabled && (
            <div ref={mapRegion} className="space-y-2">
              <p role="status" className="text-sm font-semibold text-[#2047d8] wrap-anywhere">
                {preview ? preview.name + " 미리보기 · 지도에서 실제 위치를 눌러 주세요."
                  : point ? "위치를 선택했어요. 지도를 누르면 변경할 수 있어요." : "지도에서 경기장 위치를 눌러 주세요."}
              </p>
              <NaverMap points={point ? [{ id: "venue", label: point.name || "경기장", lat: point.lat, lng: point.lng }] : []}
                onPick={pickPin} label="경기장 위치 선택" />
            </div>
          )}
          <div>
            <p className="mb-2 text-sm text-[#556277]">검색이나 지도를 사용할 수 없다면 좌표를 직접 입력하세요. 위도와 경도를 쉼표로 구분해 한 번에 붙여넣어도 돼요.</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0 space-y-1.5 text-sm font-bold">
                <span className="block">위도</span>
                <Input onPaste={pastePoint} inputMode="decimal" placeholder="37.xxxxxx" value={latitude} maxLength={20}
                  onChange={(event) => { resetLookup(); setLinkedAddress(false); setLatitude(event.target.value); }} />
              </label>
              <label className="min-w-0 space-y-1.5 text-sm font-bold">
                <span className="block">경도</span>
                <Input onPaste={pastePoint} inputMode="decimal" placeholder="127.xxxxxx" value={longitude} maxLength={20}
                  onChange={(event) => { resetLookup(); setLinkedAddress(false); setLongitude(event.target.value); }} />
              </label>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-[13px] text-[#556277]">
            <span>실제 구장 좌표로 거리를 계산해요.</span>
            {!containsContact(query) && (
              <a className="inline-flex min-h-11 items-center gap-0.5 font-bold text-[#067443]"
                href={"https://map.naver.com/p/search/" + encodeURIComponent(query)}
                rel="noopener noreferrer" target="_blank">
                네이버 지도에서 확인 <ArrowUpRight aria-hidden className="size-4" />
              </a>
            )}
          </div>
          {error && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 text-sm font-semibold text-[#923415]">{error}</p>}
          <Button type="button" className="w-full gap-1.5" size="lg" onClick={() => choose(venue)}>
            <Check aria-hidden className="size-5" />{mapsEnabled ? "이 경기장 선택" : "직접 입력한 장소 선택"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
