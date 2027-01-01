// Imported only by test/connected-local.mjs's disposable Next process.
import assert from "node:assert/strict";
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, "http://127.0.0.1:51422");
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return original(input, init);
  const req = new Request(input, init);
  const address = "경기도 수원시 영통구 예시로 23";
  if (url.origin === "https://naverapihub.apigw.ntruss.com" && url.pathname === "/search/v1/local" &&
      req.headers.get("x-ncp-apigw-api-key-id") === "local-search-test" &&
      req.headers.get("x-ncp-apigw-api-key") === "test-search-only") {
    if (url.searchParams.get("query") === "한도") return new Response("test-search-only",{status:429});
    return Response.json({ items: [{title:"가상 풋살장", address, mapy:"372700000", mapx:"1270100000"}] });
  }
  if (url.origin === "https://maps.apigw.ntruss.com" && url.pathname === "/map-geocode/v2/geocode" &&
      req.headers.get("x-ncp-apigw-api-key-id") === "local-map-test" &&
      req.headers.get("x-ncp-apigw-api-key") === "test-address-only") {
    return Response.json({status:"OK",addresses:[{roadAddress:address, x:"127.02", y:"37.27"}]});
  }
  throw new Error("Non-local request blocked");
};
