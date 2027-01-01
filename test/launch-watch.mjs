import assert from "node:assert/strict";
import test from "node:test";
import { probe, watch } from "../scripts/launch-watch.mjs";

test("anonymous public checks allow a closed gate and require a real feed", async () => {
  const fixture = (data, html="풋링크 초대장") => probe(async (url, options) => {
    assert.equal(options.method,"GET");
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    if (url === "https://footlink-gray.vercel.app/join") return new Response(html);
    assert.equal(url,"https://footlink-gray.vercel.app/api/entry-ticket");
    return Response.json(data);
  });
  const data={access:"guest", match:null, asOf:Date.now(), invitesOpen:false};
  assert.deepEqual(await fixture(data),[]);
  assert.deepEqual(await fixture({...data,invitesOpen:null}),["/api/entry-ticket"]);
  assert.deepEqual(await fixture({...data,asOf:0},"error"),["/join","/api/entry-ticket"]);
  assert.deepEqual(await probe(async()=>{throw Error("secret")}),["/join","/api/entry-ticket"]);
});

test("bounded monitor rechecks once before failing",async()=>{
  const waits=[],logs=[];
  const fixture=[["/join"],[],["/join"],["/join"]];
  const opts={check:async()=>fixture.shift(),pause:n=>waits.push(n),log:(...a)=>logs.push(a[1])};
  assert.equal(await watch(60,opts),false);
  assert.deepEqual(logs,["WARN","RECOVERED","WARN","FAIL"]);
  assert.equal(waits.length,3);
  await assert.rejects(watch(61,opts));
});
