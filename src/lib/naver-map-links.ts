import { REGION_OPTIONS } from "@/lib/constants";
import { haversineDistance } from "@/lib/utils";

export type MapDestination = { name: string; address: string; lat: number; lng: number };

// Old manual listings used the city centre as a placeholder, not the field's location.
export function isMappableCoordinate(lat: number, lng: number) {
  const center = REGION_OPTIONS[0];
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 &&
    (lat !== center.lat || lng !== center.lng) &&
    haversineDistance(center.lat, center.lng, lat, lng) <= 18;
}

export function naverLinks(venue: MapDestination, platform: "ios" | "android" | "web", origin: string) {
  const { name, address, lat, lng } = venue;
  const web = `https://map.naver.com/p/search/${encodeURIComponent(address.trim() || name)}`;
  if (platform === "web" || !isMappableCoordinate(lat, lng)) return { web, app: null };

  // Naver supplies the current departure point. Never attach a session, user location or match URL.
  const params = new URLSearchParams({
    dlat: String(lat), dlng: String(lng), dname: name, appname: new URL(origin).origin,
  }).toString().replaceAll("+", "%20");
  const app = platform === "ios"
    ? `nmap://route/car?${params}`
    : `intent://route/car?${params}#Intent;scheme=nmap;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(web)};end`;
  return { web, app };
}
