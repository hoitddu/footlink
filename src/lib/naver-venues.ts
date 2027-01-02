import { regionForAddress, venueRegion } from "@/lib/venue-regions";
import { containsContact } from "@/lib/public-text";

export type Lookup = { kind: "search" | "address"; query: string };
type Row = Record<string, unknown>;
function object(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseLookup(value: unknown): Lookup | null {
  if (!object(value) || typeof value.query !== "string" || (value.kind !== "search" && value.kind !== "address")) return null;
  const query = value.query.normalize("NFKC").trim();
  if (query.length < 2 || query.length > 160 || containsContact(query) ||
      /[\p{Cc}<>@]/u.test(query)) return null;
  if (value.kind === "address" && !regionForAddress(query)) return null;
  return { kind: value.kind, query };
}

const stringValue = (v: unknown) => typeof v === "string" ? v.trim() : "";
function coordinate(raw: unknown, isSearch: boolean) {
  if (typeof raw !== "number" && (typeof raw !== "string" || !/^-?\d+(\.\d+)?$/.test(raw))) return NaN;
  const n = Number(raw);
  // Local Search emits WGS84 multiplied by 10^7. Geocoding emits decimal strings.
  return isSearch && Math.abs(n) > 180 ? n / 10_000_000 : n;
}

function originalLink(input: unknown) {
  if (typeof input !== "string" || !input) return undefined;
  try {
    const link = new URL(input);
    if (link.protocol === "https:" && !link.username && !link.password) return input;
  } catch { /* Broken provider link. The source search page stays available. */ }
}

export function parsePlaces(kind: Lookup["kind"], value: unknown) {
  if (!object(value)) throw new Error("Invalid response");
  const local = kind === "search";
  const rows = local ? value.items : value.addresses;
  if (!Array.isArray(rows) || (!local && value.status !== "OK")) throw new Error("Invalid response");
  return rows.slice(0, 5).map((item, i) => {
    if (!object(item)) throw new Error("Invalid location");
    const lat = coordinate(local ? item.mapy : item.y, local);
    const lng = coordinate(local ? item.mapx : item.x, local);
    const roadAddress = stringValue(item.roadAddress);
    const address = local ? stringValue(item.address) || roadAddress : roadAddress || stringValue(item.jibunAddress);
    const name = local ? stringValue(item.title).replace(/<\/?b>/gi, "") : address;
    if (!name || !address || !Number.isFinite(lat) || lat < 33 || lat > 39 ||
        !Number.isFinite(lng) || lng < 124 || lng > 132) throw new Error("Invalid location");
    return { id: kind + "-" + i, name, address, roadAddress, lat, lng,
      ...(local ? { link: originalLink(item.link), category: stringValue(item.category) } : {}) };
  }).filter(place => venueRegion(place) !== null);
}

export class VenueError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function providerConfig(kind: Lookup["kind"]) {
  const search = kind === "search";
  const enabled = search ? process.env.NEXT_PUBLIC_NAVER_SEARCH_ENABLED : process.env.NEXT_PUBLIC_NAVER_MAPS_ENABLED;
  const id = (search ? process.env.NAVER_SEARCH_CLIENT_ID : process.env.NEXT_PUBLIC_NAVER_MAP_CLIENT_ID)?.trim();
  const secret = (search ? process.env.NAVER_SEARCH_CLIENT_SECRET : process.env.NAVER_MAP_CLIENT_SECRET)?.trim();
  if (enabled !== "true" || !id || !secret) return null;
  return { id, secret };
}

export async function lookupVenue(input: Lookup, config: {id: string; secret: string}, request = fetch) {
  const local = input.kind === "search";
  const url = new URL(local ? "https://naverapihub.apigw.ntruss.com/search/v1/local"
    : "https://maps.apigw.ntruss.com/map-geocode/v2/geocode");
  url.searchParams.set("query", input.query);
  if (local) {
    url.searchParams.set("display", "5");
    url.searchParams.set("start", "1");
    url.searchParams.set("format", "json");
  } else {
    // The address includes the city, so omit the old fixed Suwon bias.
    url.searchParams.set("count", "5");
  }
  // API HUB and Maps use the same header names but issue independent credentials.
  const response = await request(url, {
    headers: {
      "X-NCP-APIGW-API-KEY-ID": config.id,
      "X-NCP-APIGW-API-KEY": config.secret,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(4500), cache: "no-store", redirect: "error",
  });
  if (response.status === 429) throw new VenueError(429, "검색 한도에 도달했어요. 위치를 직접 입력해 주세요.");
  if (!response.ok) throw new Error("Location service unavailable");
  return parsePlaces(input.kind, await response.json());
}

// Best-effort burst control per server instance. Provider-side hard limits remain essential.
export function makeVenueLimiter() {
  const users = new Map<string, number>();
  let minute = -1, second = -1, burst = 0;
  return (id: string, now: number) => {
    const s = Math.floor(now / 1000);
    const m = Math.floor(s / 60);
    if (m !== minute) { minute = m; users.clear(); }
    if (s !== second) { second = s; burst = 0; }
    const used = users.get(id) ?? 0;
    if (used >= 12 || burst >= 8) return false;
    users.set(id, used + 1);
    burst++;
    return true;
  };
}
