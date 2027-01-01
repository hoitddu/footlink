// Only the browser key is public. Do not load geocoding, routing or other paid submodules.
const clientId = process.env.NEXT_PUBLIC_NAVER_MAP_CLIENT_ID?.trim();
export const naverMapEnabled = process.env.NEXT_PUBLIC_NAVER_MAPS_ENABLED === "true" && !!clientId;

type Coordinate = { lat(): number; lng(): number };
type MapView = {
  setCenter(coord: Coordinate): void;
  setZoom(level: number): void;
  fitBounds(points: Coordinate[], options: { padding: Record<string, number> }): void;
  destroy(): void;
};
type Pin = { setMap(map: null): void };
export type NaverMaps = {
  Map: new (container: HTMLElement, options: {
    center: Coordinate; zoom: number; zoomControl: boolean; scrollWheel: boolean;
  }) => MapView;
  LatLng: new (lat: number, lng: number) => Coordinate;
  Marker: new (options: {
    map: MapView; position: Coordinate; title: string; clickable: boolean; zIndex: number;
    icon: { content: HTMLElement; anchor: { x: number; y: number }; size: { width: number; height: number } };
  }) => Pin;
  Event: {
    addListener(target: MapView | Pin, type: "click", fn: (event: { coord: Coordinate }) => void): object;
    removeListener(listener: object): void;
  };
};

type MapWindow = Window & {
  naver?: { maps?: NaverMaps };
  footlinkMapReady?: () => void;
  navermap_authFailure?: () => void;
};

let loading: Promise<NaverMaps> | undefined;
let denied = false;
export const AUTH_FAILURE = "footlink:naver-map-unavailable";
export const mapAccessDenied = () => denied;

export function loadNaverMaps(): Promise<NaverMaps> {
  if (!naverMapEnabled || denied || !clientId) return Promise.reject(new Error("Map unavailable"));
  if (loading) return loading;
  const host: MapWindow = window;
  const request = new Promise<NaverMaps>((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(fail, 8500);
    let settled = false;

    function finish() {
      settled = true;
      window.clearTimeout(timer);
      script.onload = script.onerror = null;
      host.footlinkMapReady = () => {}; // Some SDK builds invoke callback after script.onload.
    }

    function fail() {
      if (settled) return;
      finish();
      script.remove();
      reject(new Error("Map unavailable"));
    }

    function ready() {
      const maps = host.naver?.maps;
      if (settled || !maps?.Map || !maps.Marker || !maps.LatLng || !maps.Event) return;
      finish();
      resolve(maps);
    }

    // Auth can fail after the first map has already been created. Take all maps offline.
    host.navermap_authFailure = () => {
      denied = true;
      window.dispatchEvent(new Event(AUTH_FAILURE));
      fail();
    };
    host.footlinkMapReady = ready;
    script.async = true;
    script.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(clientId)}&callback=footlinkMapReady`;
    script.onerror = fail;
    script.onload = ready;
    document.head.appendChild(script);
  });
  loading = request.catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
