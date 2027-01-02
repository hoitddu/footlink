"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { LoaderCircle, MapPinOff } from "lucide-react";

import { REGION_OPTIONS } from "@/lib/constants";
import { AUTH_FAILURE, loadNaverMaps, mapAccessDenied, naverMapEnabled, type NaverMaps } from "@/lib/naver-map-sdk";
import { isMappableCoordinate } from "@/lib/naver-map-links";
import { cn } from "@/lib/utils";

export type MapPoint = { id: string; lat: number; lng: number; label: string };
type Props = {
  points: MapPoint[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  onPick?: (lat: number, lng: number) => void;
  className?: string;
  label?: string;
  regionSlug?: string;
};

function makePin(index: number, selected: boolean) {
  const content = document.createElement("span");
  content.className = cn(
    "flex h-11 w-11 items-center justify-center rounded-full border-[3px] border-white text-sm font-black shadow-lg",
    selected ? "bg-[#244ff1] text-white" : "bg-[#101828] text-[#ceff30]",
  );
  content.textContent = String(index + 1);
  return { content, size: { width: 44, height: 44 }, anchor: { x: 22, y: 22 } };
}

type Scene = { sdk: NaverMaps; map: InstanceType<NaverMaps["Map"]> };

export function NaverMap({ points, onSelect, onPick, selectedId, className, regionSlug, label = "경기장 지도" }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const framingRef = useRef<string | undefined>(undefined);
  const selectionRef = useRef<string | undefined>(undefined);
  const clearPins = useRef<(() => void) | undefined>(undefined);
  const [scene, setScene] = useState<Scene>();
  const [failure, setFailure] = useState<"auth" | "network" | null>(null);
  const failed = failure !== null;
  const select = useEffectEvent((id: string) => onSelect?.(id));
  const pick = useEffectEvent((lat: number, lng: number) => onPick?.(lat, lng));
  const selectable = !!onSelect;
  const pickable = !!onPick;

  useEffect(() => {
    const el = container.current;
    if (!el || !naverMapEnabled || failed) return;
    let disposed = false;
    let active: Scene | undefined;
    const unavailable = () => {
      if (disposed) return;
      setScene(undefined);
      setFailure(mapAccessDenied() ? "auth" : "network");
    };

    async function start(element: HTMLDivElement) {
      try {
        const sdk = await loadNaverMaps();
        if (disposed || mapAccessDenied()) return;
        const { lat, lng } = REGION_OPTIONS.find(region => region.slug === regionSlug) ?? REGION_OPTIONS[0];
        const map = new sdk.Map(element, {
          center: new sdk.LatLng(lat, lng), zoom: 12, zoomControl: true, scrollWheel: false,
        });
        active = { sdk, map };
        setScene(active);
      } catch {
        unavailable();
      }
    }

    window.addEventListener(AUTH_FAILURE, unavailable);
    const observer = typeof IntersectionObserver === "undefined" ? null :
      new IntersectionObserver((entries) => {
        if (disposed || !entries.some((entry) => entry.isIntersecting)) return;
        observer?.disconnect();
        void start(el);
      });
    if (observer) observer.observe(el);
    else void start(el);
    return () => {
      disposed = true;
      observer?.disconnect();
      window.removeEventListener(AUTH_FAILURE, unavailable);
      clearPins.current?.();
      clearPins.current = undefined;
      framingRef.current = undefined;
      selectionRef.current = undefined;
      active?.map.destroy();
    };
  }, [failed, regionSlug]);

  // Keep the same map instance when results change, preserving the user's pan/zoom on rerender.
  useEffect(() => {
    if (!scene || failed) return;
    const { sdk, map } = scene;
    const listeners: object[] = [];
    const pins: InstanceType<NaverMaps["Marker"]>[] = [];
    const valid = points.filter(({ lat, lng }) => isMappableCoordinate(lat, lng));
    let live = true;
    const clear = () => {
      if (!live) return;
      live = false;
      for (const listener of listeners) sdk.Event.removeListener(listener);
      for (const pin of pins) pin.setMap(null);
    };
    clearPins.current = clear;
    try {
      const coords = valid.map(({ lat, lng }) => new sdk.LatLng(lat, lng));
      if (pickable) listeners.push(sdk.Event.addListener(map, "click", ({ coord }) => {
        if (live && coord) pick(coord.lat(), coord.lng());
      }));
      valid.forEach((point, index) => {
        const selected = selectedId === point.id || valid.length === 1;
        const marker = new sdk.Marker({
          position: coords[index], map, title: point.label, clickable: selectable,
          zIndex: selected ? valid.length + 1 : index, icon: makePin(index, selected),
        });
        pins.push(marker);
        if (selectable) listeners.push(sdk.Event.addListener(marker, "click", () => {
          if (live) select(point.id);
        }));
      });

      const framing = valid.map(({ lat, lng }) => `${lat},${lng}`).join("|");
      if (framing !== framingRef.current) {
        if (coords.length > 1) {
          map.fitBounds(coords, { padding: { top: 38, right: 48, bottom: 44, left: 38 } });
        } else if (coords.length === 1) {
          map.setCenter(coords[0]);
          if (!pickable || !framingRef.current || framingRef.current.includes("|")) map.setZoom(16);
        }
        framingRef.current = framing;
      } else if (selectedId !== selectionRef.current && coords.length > 1) {
        const i = valid.findIndex((point) => point.id === selectedId);
        if (i !== -1) map.setCenter(coords[i]);
      }
      selectionRef.current = selectedId;
    } catch {
      queueMicrotask(() => { if (live) setFailure("network"); });
    }
    return clear;
  }, [scene, points, selectedId, selectable, pickable, failed]);

  const unavailable = !naverMapEnabled || failed;
  return (
    <div role="region" aria-label={label}
      className={cn("relative isolate h-60 w-full overflow-hidden rounded-2xl border border-[#dce4f1] bg-[#f4f7fc]", className)}>
      <div ref={container} className="h-full w-full" hidden={unavailable} />
      {(!scene || unavailable) && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-1 overflow-auto p-3 text-center text-sm leading-relaxed text-[#47566e]">
          {unavailable ? (
            <>
              <MapPinOff size={22} aria-hidden />
              <strong className="text-[#101828]">지금은 지도를 표시할 수 없어요.</strong>
              <span>{pickable ? "지도 없이도 구장 주소와 좌표를 직접 입력할 수 있어요."
                : points.length ? "경기장 주소로 위치를 확인해 주세요." : "목록 보기에서 경기를 확인해 주세요."}</span>
              {failure === "network" && <button type="button" className="min-h-11 px-3 font-bold text-[#2044d4] underline"
                onClick={() => { setFailure(null); setScene(undefined); }}>지도 다시 불러오기</button>}
            </>
          ) : (
            <><LoaderCircle aria-hidden size={20} className="motion-safe:animate-spin" />네이버 지도를 불러오고 있어요.</>
          )}
        </div>
      )}
    </div>
  );
}
