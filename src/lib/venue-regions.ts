import type { RegionSlug } from "@/lib/types";

// Match the database check. These are coarse guardrails for misplaced pins,
// not administrative boundaries. The address determines the city.
const cityBounds: Record<RegionSlug, readonly [number, number, number, number]> = {
  suwon: [37.18, 37.36, 126.90, 127.16],
  hwaseong: [37.00, 37.33, 126.52, 127.21],
  osan: [37.10, 37.22, 126.99, 127.13],
  pyeongtaek: [36.88, 37.17, 126.73, 127.25],
  anyang: [37.33, 37.47, 126.84, 127.00],
  yongin: [37.07, 37.40, 127.03, 127.50],
  ansan: [37.15, 37.40, 126.38, 126.96],
};
export const SERVICE_CITIES = "수원·화성(동탄)·오산·평택·안양·용인·안산";

const cities = new Map<string, RegionSlug>([
  ["수원", "suwon"], ["화성", "hwaseong"], ["동탄", "hwaseong"],
  ["오산", "osan"], ["평택", "pyeongtaek"], ["안양", "anyang"],
  ["용인", "yongin"], ["안산", "ansan"],
]);

export function regionForAddress(address: string): RegionSlug | null {
  if (typeof address !== "string" || address.length > 255 || /\p{Cc}/u.test(address)) return null;
  const match = /^(?:대한민국\s*)?(?:경기(?:도)?\s*)?(?:(수원|화성|오산|평택|안양|용인|안산)시?|(동탄)구?)\s+\S/.exec(address.trim());
  return match ? cities.get(match[1] ?? match[2]) ?? null : null;
}

export function inVenueArea(lat: number, lng: number, region?: RegionSlug) {
  // Old manual listings used the Suwon centre as a placeholder.
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 37.2636 && lng === 127.0286)) return false;
  const inside = ([south, north, west, east]: readonly number[]) =>
    lat >= south && lat <= north && lng >= west && lng <= east;
  return region ? inside(cityBounds[region]) : Object.values(cityBounds).some(inside);
}

export function venueRegion(place: { address: string; lat: number; lng: number }) {
  const region = regionForAddress(place.address);
  return region && inVenueArea(place.lat, place.lng, region) ? region : null;
}
