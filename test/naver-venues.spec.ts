import { test, expect } from "@playwright/test";
import { cleanVenue, readFavorites, venueKey } from "@/lib/favorite-venues";
import { isSuwonPlace } from "@/lib/listing-validation";
import { makeVenueLimiter, lookupVenue, parseLookup, parsePlaces } from "@/lib/naver-venues";

const profile = { name: "풋링크 테스트 필드", address: "경기도 수원시 영통구 테스트로 2", lat: 37.28, lng: 127.01 };
const sample = {
  title: "<b>풋링크</b> 테스트 필드", address: profile.address,
  mapx: "1270100000", mapy: "372800000", link: "javascript:alert(1)",
};
const config = { id: "fake-id", secret: "fake-secret" };

test("host-confirmed public venue fields only, stale values and center placeholders discarded", () => {
  const raw = { ...profile, contact_link: "not-a-favorite", id: "not-stored", message: "not-saved" };
  expect(cleanVenue(raw)).toEqual(profile);
  expect(readFavorites(JSON.stringify([raw, raw, {}, null]))).toEqual([profile]);
  expect(readFavorites("broken")).toEqual([]);
  expect(venueKey({ ...profile, name: profile.name+" " })).toEqual(venueKey(profile));
  expect(cleanVenue({ ...profile, address:"서울 강남구" })).toBeNull();
  expect(cleanVenue({ ...profile, name:"01012345678" })).toBeNull();
  expect(isSuwonPlace({ ...profile, lat:37.2636, lng:127.0286 })).toBe(false);
});

test("venue requests exclude contacts, controls, empty, very long and unsupported addresses", () => {
  expect(parseLookup({kind:"address", query:profile.address})).toEqual({kind:"address", query:profile.address});
  for (const query of ["", "1", "010-1234-5678", "test@example.org", "https://test.com", "문자\n스팸", "가".repeat(161)]) {
    expect(parseLookup({kind:"search", query})).toBeNull();
  }
  expect(parseLookup({kind:"address", query:"수원역로 50"})).toBeNull();
  expect(parseLookup({kind:"url", query:"valid"})).toBeNull();
});

test("API HUB local search uses gateway authentication, result order and WGS84 coordinates", async () => {
  const result = await lookupVenue({kind:"search", query:profile.name}, config, async (url, opts) => {
    const endpoint = new URL(String(url));
    expect(endpoint.origin + endpoint.pathname).toBe("https://naverapihub.apigw.ntruss.com/search/v1/local");
    expect(Object.fromEntries(endpoint.searchParams)).toEqual({
      query: profile.name, display: "5", start: "1", format: "json",
    });
    expect(endpoint.toString()).not.toContain(config.secret);
    expect(opts).toMatchObject({redirect:"error",cache:"no-store"});
    const headers = new Headers(opts?.headers);
    expect(headers.get("X-NCP-APIGW-API-KEY-ID")).toBe(config.id);
    expect(headers.get("X-NCP-APIGW-API-KEY")).toBe(config.secret);
    expect(headers.get("X-Naver-Client-Secret")).toBeNull();
    expect(headers.get("X-Naver-Client-Id")).toBeNull();
    return Response.json({items:[sample,{...sample,title:"제2구장"}]});
  });
  expect(result[0]).toMatchObject(profile);
  expect(result[0].link).toBeUndefined();
  expect(result[1].name).toBe("제2구장");
  expect(JSON.stringify(result)).not.toContain(config.secret);
});

test("address lookup uses Maps credentials and decimal coordinates, failures never echo provider messages", async () => {
  const params = {kind:"address" as const, query:profile.address};
  const results = await lookupVenue(params, config, async (url, opts) => {
    expect(new URL(String(url)).origin).toBe("https://maps.apigw.ntruss.com");
    const headers = new Headers(opts?.headers);
    expect(headers.get("X-NCP-APIGW-API-KEY")).toBe(config.secret);
    expect(headers.get("X-Naver-Client-Secret")).toBeNull();
    return Response.json({status:"OK", addresses:[{roadAddress:profile.address,x:"127.01",y:"37.28"}]});
  });
  expect(results[0]).toMatchObject({lat:37.28,lng:127.01,address:profile.address});
  expect(() => parsePlaces("search",{items:[{...sample,mapx:"bad"}]})).toThrow();
  await expect(lookupVenue(params, config, async () => new Response(config.secret,{status:429})))
    .rejects.toMatchObject({status:429});
  await expect(lookupVenue(params, config, async () => new Response(config.secret,{status:401})))
    .rejects.toThrow("Location service unavailable");
});

test("venue requests are bounded per user and per server instance", () => {
  const allow = makeVenueLimiter();
  for (let i=0;i<12;i++) expect(allow("one", i*1000)).toBe(true);
  expect(allow("one", 13_000)).toBe(false);
  for (let i=0;i<8;i++) expect(allow("other"+i,14_000)).toBe(true);
  expect(allow("overflow",14_000)).toBe(false);
  expect(allow("one",60_000)).toBe(true);
});

test("demo search route rejects cross-origin, invalid and unconfigured requests before calling providers", async ({ request }) => {
  const origin = "http://127.0.0.1:3100";
  const post = (source: string, query: string) => request.post(origin+"/api/venues", {
    headers:{origin:source},data:{kind:"search",query},
  });
  expect((await post("https://foreign.example",profile.name)).status()).toBe(403);
  expect((await post(origin,"01012345678")).status()).toBe(400);
  expect((await post(origin,"가".repeat(3000))).status()).toBe(400);
  const r = await post(origin,profile.name);
  expect(r.status()).toBe(503);
  expect(r.headers()["cache-control"]).toContain("no-store");
});
