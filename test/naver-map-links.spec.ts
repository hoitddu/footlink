import { expect, test } from "@playwright/test";
import { isMappableCoordinate, naverLinks } from "@/lib/naver-map-links";

const venue = {
  name: "영통 & 풋살 #Intent;end",
  address: "경기 수원시 영통구 테스트로 10",
  lat: 37.2551,
  lng: 127.0765,
};
const source = "https://footlink.example/match/123?private=1";

test("Naver Maps opens the public address on the web and omits the current URL", () => {
  const { app, web } = naverLinks(venue, "web", source);
  expect(app).toBeNull();
  expect(web).toBe("https://map.naver.com/p/search/" + encodeURIComponent(venue.address));
});

test("app routes have only destination and origin, with a safe Android fallback", () => {
  const ios = naverLinks(venue, "ios", source);
  const url = new URL(ios.app!);
  expect(url.protocol).toBe("nmap:");
  expect(url.hostname + url.pathname).toBe("route/car");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    dlat: String(venue.lat), dlng: String(venue.lng),
    dname: venue.name, appname: "https://footlink.example",
  });
  const android = naverLinks(venue, "android", source);
  expect(android.app?.split("#Intent;")).toHaveLength(2);
  expect(android.app).toContain("package=com.nhn.android.nmap;");
  expect(android.app).toContain("S.browser_fallback_url=" + encodeURIComponent(android.web));
  expect(android.app).not.toContain("private");
});

test("missing, out-of-area and old placeholder coordinates never launch turn-by-turn routes", () => {
  for (const [lat, lng] of [[NaN, 127], [37, Infinity], [0, 0], [37.2636, 127.0286], [37.5666, 126.9784]]) {
    expect(isMappableCoordinate(lat, lng)).toBe(false);
    for (const device of ["ios", "android"] as const) {
      const result = naverLinks({ ...venue, lat, lng }, device, source);
      expect(result.app).toBeNull();
      expect(result.web).toContain(encodeURIComponent(venue.address));
    }
  }
});
