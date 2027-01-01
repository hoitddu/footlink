"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Info, LoaderCircle, MapPin, Search } from "lucide-react";

import { Button, ChoiceButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isSuwonPlace } from "@/lib/listing-validation";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";

export type PlaceSearchResult = {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
};

type KakaoPlace = {
  id: string | number;
  place_name: string;
  address_name?: string;
  road_address_name?: string;
  x: string | number;
  y: string | number;
};

type KakaoSearchStatus = string;

type KakaoLatLng = object;

type KakaoMap = {
  setBounds(bounds: KakaoLatLngBounds): void;
};

type KakaoMarker = {
  setMap(map: KakaoMap | null): void;
};

type KakaoLatLngBounds = {
  extend(position: KakaoLatLng): void;
};

type KakaoInfoWindow = {
  setContent(content: string): void;
  open(map: KakaoMap, marker: KakaoMarker): void;
  close(): void;
};

type KakaoPlaces = {
  keywordSearch(
    query: string,
    callback: (data: KakaoPlace[], status: KakaoSearchStatus) => void,
  ): void;
};

type KakaoApi = {
  maps: {
    load(callback: () => void): void;
    LatLng: new (lat: number, lng: number) => KakaoLatLng;
    Map: new (
      container: HTMLDivElement,
      options: { center: KakaoLatLng; level: number },
    ) => KakaoMap;
    Marker: new (options: { map: KakaoMap; position: KakaoLatLng }) => KakaoMarker;
    LatLngBounds: new () => KakaoLatLngBounds;
    InfoWindow: new (options: { zIndex: number }) => KakaoInfoWindow;
    event: {
      addListener(
        target: KakaoMarker,
        eventName: "click" | "mouseover" | "mouseout",
        handler: () => void,
      ): void;
    };
    services: {
      Places: new () => KakaoPlaces;
      Status: {
        OK: string;
      };
    };
  };
};

declare global {
  interface Window {
    kakao?: KakaoApi;
  }
}

const SUWON_CENTER = { lat: 37.2636, lng: 127.0286 };
const KAKAO_SCRIPT_ID = "kakao-map-sdk";
const KAKAO_MAP_KEY = process.env.NEXT_PUBLIC_KAKAO_MAP_APP_KEY;
const MAP_READY_TIMEOUT_MS = 2000;

function normalizeKakaoPlace(place: KakaoPlace): PlaceSearchResult {
  const address = place.road_address_name || place.address_name || place.place_name;

  return {
    id: String(place.id),
    name: place.place_name,
    address,
    lat: Number(place.y),
    lng: Number(place.x),
  };
}

export function KakaoPlacePicker({
  initialQuery = "",
  onOpenChange,
  onSelectPlace,
}: {
  initialQuery?: string;
  onOpenChange: (open: boolean) => void;
  onSelectPlace: (place: PlaceSearchResult) => void;
}) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<KakaoMap | null>(null);
  const placesRef = useRef<KakaoPlaces | null>(null);
  const markersRef = useRef<KakaoMarker[]>([]);
  const infoWindowRef = useRef<KakaoInfoWindow | null>(null);
  const [placeQuery, setPlaceQuery] = useState(initialQuery);
  const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([]);
  const [isMapReady, setIsMapReady] = useState(false);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [placeSearchError, setPlaceSearchError] = useState("");
  const [manualEntryEnabled, setManualEntryEnabled] = useState(!KAKAO_MAP_KEY);
  const [manualPlaceName, setManualPlaceName] = useState(initialQuery);
  const [manualAddress, setManualAddress] = useState("");

  useEffect(() => {
    if (!KAKAO_MAP_KEY) {
      return;
    }

    if (window.kakao?.maps?.services) {
      window.kakao.maps.load(() => setIsMapReady(true));
      return;
    }

    const existingScript = document.getElementById(KAKAO_SCRIPT_ID) as HTMLScriptElement | null;
    const handleLoad = () => {
      window.kakao?.maps.load(() => setIsMapReady(true));
    };

    if (existingScript) {
      existingScript.addEventListener("load", handleLoad);

      return () => {
        existingScript.removeEventListener("load", handleLoad);
      };
    }

    const script = document.createElement("script");
    script.id = KAKAO_SCRIPT_ID;
    script.async = true;
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${KAKAO_MAP_KEY}&autoload=false&libraries=services`;
    script.onload = handleLoad;
    script.onerror = () => {
      setManualEntryEnabled(true);
      setPlaceSearchError("카카오 지도를 불러오지 못했습니다. 직접 입력으로 계속해 주세요.");
    };

    document.head.appendChild(script);
  }, []);

  useEffect(() => {
    if (!KAKAO_MAP_KEY || isMapReady || manualEntryEnabled) {
      return;
    }

    const timer = window.setTimeout(() => {
      setManualEntryEnabled(true);
      setPlaceSearchError("카카오 지도가 아직 준비되지 않았습니다. 직접 입력으로 계속해 주세요.");
    }, MAP_READY_TIMEOUT_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isMapReady, manualEntryEnabled]);

  useEffect(() => {
    if (manualEntryEnabled || !isMapReady || !mapContainerRef.current || !window.kakao?.maps) {
      return;
    }

    try {
      const kakao = window.kakao;
      const center = new kakao.maps.LatLng(SUWON_CENTER.lat, SUWON_CENTER.lng);

      mapRef.current = new kakao.maps.Map(mapContainerRef.current, {
        center,
        level: 5,
      });
      placesRef.current = new kakao.maps.services.Places();
      infoWindowRef.current = new kakao.maps.InfoWindow({ zIndex: 3 });
    } catch {
      const timer = window.setTimeout(() => {
        setManualEntryEnabled(true);
        setIsMapReady(false);
        setPlaceSearchError("지도를 열 수 없어요. 경기장을 직접 입력해 주세요.");
      }, 0);
      return () => window.clearTimeout(timer);
    }
    return () => {
      markersRef.current.forEach((marker) => marker.setMap(null));
      markersRef.current = [];
      mapRef.current = null;
      placesRef.current = null;
      infoWindowRef.current = null;
    };
  }, [isMapReady, manualEntryEnabled]);

  function clearMarkers() {
    markersRef.current.forEach((marker) => marker.setMap(null));
    markersRef.current = [];
  }

  function handleSelectPlace(place: PlaceSearchResult) {
    if (!isSuwonPlace(place)) {
      setPlaceSearchError("수원시 경기장을 선택해 주세요. 직접 입력할 때는 주소를 수원시로 시작해 주세요.");
      return;
    }
    setPlaceResults([]);
    setPlaceSearchError("");
    onSelectPlace(place);
    onOpenChange(false);
  }

  function handleManualPlaceSubmit() {
    const name = manualPlaceName.trim();
    const address = manualAddress.trim();

    if (!name || !address) {
      setPlaceSearchError("경기장 이름과 수원 주소를 모두 입력해 주세요.");
      return;
    }

    handleSelectPlace({
      id: `manual-${Date.now()}`,
      name,
      address,
      lat: SUWON_CENTER.lat,
      lng: SUWON_CENTER.lng,
    });
  }

  function displayMarkers(results: PlaceSearchResult[]) {
    if (!window.kakao?.maps || !mapRef.current) {
      return;
    }

    clearMarkers();

    const kakao = window.kakao;
    const map = mapRef.current;
    const bounds = new kakao.maps.LatLngBounds();

    results.forEach((result) => {
      const position = new kakao.maps.LatLng(result.lat, result.lng);
      const marker = new kakao.maps.Marker({
        map,
        position,
      });

      kakao.maps.event.addListener(marker, "click", () => {
        handleSelectPlace(result);
      });

      kakao.maps.event.addListener(marker, "mouseover", () => {
        const label = document.createElement("div");
        label.style.cssText = "padding:8px 12px;font-size:13px;color:#101828;font-weight:600;";
        label.textContent = result.name;
        infoWindowRef.current?.setContent(label.outerHTML);
        infoWindowRef.current?.open(map, marker);
      });

      kakao.maps.event.addListener(marker, "mouseout", () => {
        infoWindowRef.current?.close();
      });

      markersRef.current.push(marker);
      bounds.extend(position);
    });

    if (results.length > 0) {
      map.setBounds(bounds);
    }
  }

  function runPlaceSearch() {
    const query = placeQuery.trim();

    if (!query) {
      setPlaceSearchError("장소 이름을 먼저 입력해 주세요.");
      return;
    }

    if (!window.kakao?.maps?.services || !placesRef.current) {
      setManualEntryEnabled(true);
      setPlaceSearchError("카카오 지도가 아직 준비되지 않았습니다. 직접 입력으로 계속해 주세요.");
      return;
    }

    setIsSearchingPlaces(true);
    setPlaceSearchError("");

    const kakao = window.kakao;

    const searchService = placesRef.current;
    searchService.keywordSearch(
      query,
      (data: KakaoPlace[], status: KakaoSearchStatus) => {
        if (searchService !== placesRef.current) return;
        setIsSearchingPlaces(false);

        if (status !== kakao.maps.services.Status.OK) {
          setPlaceResults([]);
          clearMarkers();
          setPlaceSearchError("검색 결과가 없습니다. 다른 키워드로 다시 시도해 주세요.");
          return;
        }

        const results = data.map(normalizeKakaoPlace).slice(0, 8);

        if (results.length === 0) {
          setPlaceResults([]);
          clearMarkers();
          setPlaceSearchError("검색 결과가 없습니다. 다른 키워드로 다시 시도해 주세요.");
          return;
        }

        setPlaceResults(results);
        displayMarkers(results);
      },
    );
  }

  function switchMode(manual: boolean) {
    setManualEntryEnabled(manual);
    setPlaceSearchError("");
    setPlaceResults([]);
    setIsSearchingPlaces(false);
  }

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetTitle className="flex items-center gap-2 text-[23px] font-extrabold tracking-tight">
          <MapPin aria-hidden className="size-5 text-[#244ff1]" />장소 찾기
        </SheetTitle>
        <SheetDescription className="mt-1 text-sm leading-6 text-[#556277]">
          {manualEntryEnabled
            ? "경기장 이름과 수원시 주소를 입력해 주세요."
            : "수원 지역 경기장 이름이나 주소로 검색하세요."}
        </SheetDescription>
        {KAKAO_MAP_KEY && (isMapReady || !manualEntryEnabled) && (
          <div role="group" aria-label="경기장 입력 방법" className="mt-4 grid grid-cols-2 gap-2">
            <ChoiceButton onClick={() => { if (manualEntryEnabled) switchMode(false); }} selected={!manualEntryEnabled} disabled={!isMapReady}>
              지도로 찾기
            </ChoiceButton>
            <ChoiceButton onClick={() => { if (!manualEntryEnabled) switchMode(true); }} selected={manualEntryEnabled}>직접 입력</ChoiceButton>
          </div>
        )}

        {!manualEntryEnabled ? (
          <>
            <div className="mt-4 flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#556277]" />
                <Input
                  value={placeQuery}
                  onChange={(event) => {
                    setPlaceQuery(event.target.value);
                    setManualPlaceName(event.target.value);
                    setPlaceSearchError("");
                  }}
                  className="pl-9"
                  aria-label="경기장 이름 또는 주소 검색"
                  placeholder="경기장 이름 또는 주소 검색"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && !isSearchingPlaces) {
                      event.preventDefault();
                      runPlaceSearch();
                    }
                  }}
                />
              </div>
              <Button
                type="button"
                className="shrink-0 rounded-xl px-4"
                onClick={runPlaceSearch}
                disabled={isSearchingPlaces || !placeQuery.trim() || !isMapReady}
              >
                {isSearchingPlaces ? (
                  <><LoaderCircle className="h-4 w-4 animate-spin" /><span className="sr-only">검색 중</span></>
                ) : "검색"}
              </Button>
            </div>
            <p className="my-2.5 text-[13px] text-[#556277]" role="status">
              {isMapReady ? "검색어가 카카오맵에 전달돼요." : "지도를 불러오는 중이에요."}
            </p>
            {placeSearchError ? (
              <p role="alert" className="mb-3 rounded-xl bg-[#fff1ec] px-3 py-2 text-sm font-semibold text-[#923415]">{placeSearchError}</p>
            ) : null}
            <div ref={mapContainerRef} className="isolate h-[min(30dvh,240px)] overflow-hidden rounded-xl border border-[#e1e6ef] bg-[#f4f6fa]" />
            {placeResults.length > 0 ? (
              <div className="mt-3 divide-y divide-[#e4e8f0]">
                <p role="status" className="py-2 text-sm font-bold">{placeResults.length}곳을 찾았어요</p>
                {placeResults.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    onClick={() => handleSelectPlace(place)}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-3.5 text-left hover:bg-[#f4f6fa]"
                  >
                    <MapPin className="size-4 shrink-0 text-[#244ff1]" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold wrap-anywhere">{place.name}</span>
                      <span className="mt-1 block text-sm leading-5 text-[#556277]">{place.address}</span>
                    </span>
                    <ArrowRight aria-hidden className="size-4 shrink-0 text-[#556277]" />
                  </button>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <div className="mt-4 space-y-4">
            <label className="block space-y-2">
              <span className="block text-sm font-bold">경기장 이름</span>
              <Input
                value={manualPlaceName}
                onChange={(event) => {
                  setManualPlaceName(event.target.value);
                  setPlaceSearchError("");
                }}
                placeholder="경기장 이름"
              />
            </label>
            <label className="block space-y-2">
              <span className="block text-sm font-bold">경기장 주소</span>
              <Input
                value={manualAddress}
                onChange={(event) => {
                  setManualAddress(event.target.value);
                  setPlaceSearchError("");
                }}
                placeholder="수원시 영통구 도로명과 건물번호"
              />
            </label>
            {placeSearchError ? (
              <p role="alert" className="rounded-xl bg-[#fff1ec] px-3 py-2 text-sm font-semibold text-[#923415]">{placeSearchError}</p>
            ) : null}
            <p className="flex items-start gap-2 rounded-xl bg-[#f4f6fa] px-3 py-2.5 text-[13px] leading-5 text-[#556277]">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
              경기장 주소는 공개돼요. 직접 입력하면 정확한 거리는 표시되지 않아요.
            </p>
            <Button type="button" className="w-full" size="lg" onClick={handleManualPlaceSubmit}>
              직접 입력한 장소 선택
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
