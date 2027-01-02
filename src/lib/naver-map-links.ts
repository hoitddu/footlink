import { inVenueArea } from "@/lib/venue-regions";

export type MapDestination = { name: string; address: string; lat: number; lng: number };

export function isMappableCoordinate(lat: number, lng: number) {
  return inVenueArea(lat, lng);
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
