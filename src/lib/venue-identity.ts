import type { Venue } from "@/lib/favorite-venues";
import { haversineDistance } from "@/lib/utils";
// Suwon City 2026-03-20, https://www.data.go.kr/data/15051577/fileData.do
import grounds from "./suwon-grounds.json";

export const publicGrounds = grounds;
const compact = (s: string) => s.normalize("NFKC").replace(/\s/g, "");
const street = (s: string) => compact(s)
  .replace(/^(대한민국)?(경기도?)?(수원|화성|오산|평택|안양|용인|안산)시?/, "$3")
  .replace(/번지$/, "");
type Reference = Venue & { roadAddress?: string; category?: string };

function sameLocation(venue: Venue, ref: Reference) {
  const address = street(venue.address);
  return !!address && !!compact(venue.name) && compact(venue.name) === compact(ref.name) &&
    [ref.address, ref.roadAddress].some(a => a && street(a) === address) &&
    haversineDistance(venue.lat, venue.lng, ref.lat, ref.lng) <= 0.15;
}

export function publicGroundStatus(venue: Venue) {
  const ref = grounds.find(g => compact(g.name) === compact(venue.name));
  if (!ref) return "unknown";
  return sameLocation(venue, ref) ? "match" : "conflict";
}

export function matchesSearch(venue: Venue, results: unknown) {
  if (!Array.isArray(results)) return false;
  return results.slice(0, 5).some((row: Reference) => row && typeof row.name === "string" &&
    typeof row.address === "string" && (!row.roadAddress || typeof row.roadAddress === "string") &&
    Number.isFinite(row.lat) && Number.isFinite(row.lng) &&
    typeof row.category === "string" && /축구장|풋살장|축구경기장|축구,풋살|축구>경기장/.test(row.category) &&
    sameLocation(venue, row));
}
