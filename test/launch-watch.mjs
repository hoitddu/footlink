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

const published = ["운영 및 개인정보 보호 책임자", "항목별 보관 기간과 파기 방법", "처리 위탁", "국외 처리"]
  .map(label => "<p class='notice'>" + label + " · private-data</p>").join("");
const pending = "<p>필수 안내를 게시하기 전에는 신규 초대를 받지 않습니다.</p>";
const account = '<nav aria-label="계정 안내"></nav>';
const login = '<form method="post" action="/auth/start"><input type="hidden" name="provider" value="kakao"/>' +
  '<button type="submit" class="disabled:pointer-events-none">카카오로 계속하기</button></form>';

async function run({ privacy = published, controls = login, gates = [false], rounds = 1 } = {}) {
  const calls = [], logs = [];
  const request = async (url, options) => {
    calls.push([url,options]);
    if (url.endsWith("/join")) return new Response("<p>친구가 보낸 풋링크 초대장</p>");
    if (url.endsWith("/api/entry-ticket")) return Response.json({
      access:"guest", match:{id:"private-data"}, asOf:Date.now(), invitesOpen:gates.shift(),
    });
    if (url.endsWith("/privacy")) return new Response(privacy,{status:privacy ? 200 : 503});
    if (url.endsWith("/account") && controls !== null) return new Response(account + controls);
    throw Error("private-data");
  };
  const ok = await watch(rounds,{request,pause:async()=>{},log:(...line)=>logs.push(line.slice(1).join(" "))});
  assert.ok(calls.every(([url,opts]) => /^https:\/\/footlink-gray\.vercel\.app\/(join|account|privacy|api\/entry-ticket)$/.test(url)
    && opts.method === "GET" && opts.credentials === "omit" && opts.redirect === "error" && opts.referrerPolicy === "no-referrer"));
  assert.doesNotMatch(logs.join(" "), /private-data|<[^>]+>/);
  return {ok, logs, routes:calls.map(([url])=>new URL(url).pathname)};
}

test("settings are sampled once and open/closed use the same fresh guest tickets, even after a retry",async()=>{
  const {ok,logs,routes} = await run({gates:[null,false,true],rounds:2});
  assert.equal(ok,true);
  assert.deepEqual(routes.sort(),["/account","/api/entry-ticket","/api/entry-ticket","/api/entry-ticket","/join","/join","/join","/privacy"]);
  assert.match(logs[0],/SETUP 개인정보 안내 게시 · 카카오 버튼 있음 · 실제 로그인과 가입은 별도 확인/);
  assert.deepEqual(logs.filter(l=>l.startsWith("INVITES")),[
    "INVITES 신규 초대 확인 불가","INVITES 신규 초대 닫힘","INVITES 신규 초대 열림",
  ]);
  assert.ok(logs.some(l=>l.startsWith("RECOVERED")));
});

test("closed launch can be healthy and serialized labels are not visible controls",async()=>{
  const hidden = "<script>self.__next_f.push(['" + published + login + "'])</script>" +
    "<!--" + login + "--><template>" + login + "</template>";
  const {ok,logs} = await run({privacy:pending+hidden,controls:hidden});
  assert.equal(ok,true);
  assert.match(logs[0],/개인정보 안내 준비 중 · 카카오 버튼 없음/);
  assert.match(logs[1],/신규 초대 닫힘/);
  assert.match(logs[2],/^OK 초대 화면과 경기 API 응답 정상/);
  assert.deepEqual(await probe(async url=> url.endsWith("/join")
    ? new Response("<script>풋링크 초대장</script>")
    : Response.json({access:"guest",match:null,asOf:Date.now(),invitesOpen:true})),["/join"]);
});

test("a disabled, hidden or unrelated form cannot confirm Kakao",async()=>{
  for (const controls of [login.replace("<button ", "<button disabled "),
    login.replace("<form ", "<form hidden "), login.replace("kakao","google"),
    login.replace("/auth/start","/elsewhere"), "<p>카카오로 계속하기</p>"]) {
    const {logs} = await run({controls});
    assert.match(logs[0],/카카오 버튼 없음/);
  }
});

test("unavailable settings do not cause extra requests or print arbitrary errors",async()=>{
  const {ok,logs,routes} = await run({privacy:null,controls:null});
  assert.equal(ok,true);
  assert.equal(routes.length,4);
  assert.match(logs[0],/개인정보 안내 확인 불가 · 카카오 버튼 확인 불가/);
});
