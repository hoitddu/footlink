// All redirect targets are loopback. Exercise a real Next page and a simulated Kakao round trip.
import assert from "node:assert/strict";
import { withSocialFixture } from "./social-connected.mjs";

export function makeJoinFixture(app, api, fixture) {
  const matchId = fixture.id;
  const generic = 'd'.repeat(64);
  const token = "abc9".repeat(16);
  let active = false, used = 0, hosted = 0, hostScenario = false;
  function handle(req,path,reply) {
    if (!active) return false;
    if (path === "/rest/v1/matches") {
      reply(200,[fixture]);
      return true;
    }
    if (path === "/rest/v1/rpc/launch_signal") {
      let raw="";
      req.on("data",chunk=>{raw+=chunk;});
      req.on("end",()=>{assert.deepEqual(JSON.parse(raw),{p_step:"feedback_join"});reply(200,true);});
      return true;
    }
    if (path === "/rest/v1/rpc/beta_status") {
      reply(200,{enrolled:hostScenario ? hosted>0 : used>0,operator:false,suspended:false});
      return true;
    }
    if (!["/rest/v1/rpc/group_invite_info","/rest/v1/rpc/group_signup"].includes(path)) return false;
    let raw = "";
    req.on("data",b=>{raw+=b;});
    req.on("end",()=>{
      const data=JSON.parse(raw);
      if (path.endsWith("info")) {
        if (data.p_token === generic) return reply(200,{status:"open",matchId:null});
        if (data.p_token === "e".repeat(64)) return reply(200,{status:"full"});
        if (data.p_token !== token) return reply(200,{status:"expired"});
        if (used) return reply(200,{status:"full",matchId});
        return reply(200,{status:"open",matchId});
      }
      const hosting = data.p_token === generic;
      assert.deepEqual(data,{p_token:hosting ? generic : token,p_adult:true,p_consent:true,p_sharing:true,p_consent_version:"2027-01-01.v2",
        p_nickname:"골키퍼",p_age:30,p_skill:"low"});
      if (hosting) hosted++;
      else used++;
      reply(200,{status:"joined",matchId:hosting ? null : matchId});
    });
    return true;
  }
  async function run(browser) {
    assert.equal(app,"http://127.0.0.1:3100");
    const page = await browser.newPage({viewport:{width:320,height:760}, userAgent:"Mozilla/5.0 (iPhone) KAKAOTALK",serviceWorkers:"block"});
    const button = name => page.getByRole("button",{name,exact:true});
    page.setDefaultTimeout(12000);
    const leaked=[];
    await page.route("**/*",route=>{
      const request=route.request(), url=new URL(request.url());
      for (const secret of [token,generic]) {
        if (request.url().split("#")[0].includes(secret) || request.headers().referer?.includes(secret)) leaked.push(url.pathname);
      }
      if (used && url.origin===app && url.pathname==="/match/"+matchId && request.isNavigationRequest()) {
        return route.fulfill({contentType:"text/html",body:"<p>도착</p>"});
      }
      return [app,api].includes(url.origin) ? route.continue() : route.abort();
    });
    active=true;
    try {
      await withSocialFixture(async()=>{
        const href=app+"/join#"+token;
        await page.goto(app+"/join#wrong");
        await page.getByText(/끝까지 복사/).waitFor();
        await page.getByText("이 화면에서 문제가 생겼나요?").click();
        await button("불편 알리기").click();
        await page.getByText("운영 화면에 접수됐어요.").waitFor();
        // A valid bearer for one match cannot silently enroll someone for another.
        await page.evaluate(t=>sessionStorage.setItem("fl.group.v1",JSON.stringify({
          token:t,until:Date.now()+60000,matchId:"00000000-0000-4000-8000-000000000099"
        })),token);
        await page.reload();
        await page.getByText(/끝까지 복사/).waitFor();
        assert.equal(used,0);
        assert.equal(await page.evaluate(()=>sessionStorage.getItem("fl.group.v1")),null);
        await page.goto(app+"/join#"+"f".repeat(64));
        await page.getByText(/초대 기간이 끝났어요/).waitFor();
        await page.goto(href);
        await page.waitForURL(app+"/match/"+matchId);
        await button("참여 요청").waitFor();
        assert.equal(await button("카카오로 계속하기").count(),0);
        assert.equal(await page.getByRole("checkbox").count(),0);
        assert.equal(used,0);
        await page.reload();
        await button("참여 요청").click();
        await button("초대 링크 복사").waitFor();
        assert.equal(page.url(),app+"/join");
        assert.equal(used,0);
        assert.equal(await button("Google로 계속하기").count(),0);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        await page.reload();
        await button("카카오로 계속하기").click();
        await page.getByRole("heading",{name:"처음 한 번만 알려주세요"}).waitFor();
        assert.equal(used,0);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        assert.equal(await page.locator('input:checked').count(),0);
        assert.equal(await page.locator('button[aria-pressed=true]').count(),0);
        await page.getByPlaceholder("앱에서 보일 이름").fill("골키퍼");
        await button("30대").click();
        await button("초급").click();
        await button("참여 내용 확인").click();
        assert.equal(used,0);
        for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
        await button("참여 내용 확인").click();
        await page.waitForURL(app+"/match/"+matchId);
        assert.equal(used,1);
        assert.equal(await page.evaluate(t=>JSON.stringify([localStorage,sessionStorage]).includes(t),token),false);
        await page.goto(href);
        await page.waitForURL(app+"/match/"+matchId);
        assert.equal(used,1);
        await page.context().clearCookies();
        await page.goto(app+"/join#"+"e".repeat(64));
        await page.getByText(/이번 초대 인원이 다 찼어요/).waitFor();
        assert.equal(await page.getByRole("link",{name:"초대 경기 먼저 보기"}).count(),0);
        await page.goto(href);
        const login = page.getByRole("link",{name:"기존 회원 로그인",exact:true});
        await login.waitFor();
        assert.equal(await page.getByRole("link",{name:"초대 경기 먼저 보기"}).getAttribute("href"),"/match/"+matchId);
        assert.equal(await page.evaluate(t=>JSON.stringify([localStorage,sessionStorage]).includes(t),token),false);
        assert.equal(await page.getByRole("checkbox").count(),0);
        await login.click();
        await button("카카오로 계속하기").click();
        await page.waitForURL(app+"/match/"+matchId);
        assert.equal(used,1);
        await page.context().clearCookies();
        hostScenario = true; // Independent fixture for the unbound invitation.
        await page.goto(app+"/join#"+generic);
        await page.waitForURL(app+"/home");
        assert.equal(await button("카카오로 계속하기").count(),0);
        assert.equal(await page.getByRole("checkbox").count(),0);
        assert.equal(hosted,0);
        await page.goto(app+"/create");
        await button("카카오로 계속하기").waitFor();
        assert.equal(page.url(),app+"/join");
        await button("초대 링크 복사").waitFor();
        await button("카카오로 계속하기").click();
        await page.getByRole("heading",{name:"처음 한 번만 알려주세요"}).waitFor();
        await page.getByPlaceholder("앱에서 보일 이름").fill("골키퍼");
        await button("30대").click();
        await button("초급").click();
        assert.equal(hosted,0);
        assert.equal(await page.locator("input:checked").count(),0);
        const boxes=await page.getByRole("checkbox").all();
        assert.equal(boxes.length,3);
        for (const box of boxes) await box.check();
        await button("모집 작성하기").click();
        await page.waitForURL(app+"/create");
        assert.equal(hosted,1);
        assert.equal(used,1);
        assert.equal(await page.evaluate(t=>JSON.stringify([localStorage,sessionStorage]).includes(t),generic),false);
        assert.deepEqual(leaked,[]);
        console.log("PASS single group link, Kakao browser round trip, three required decisions, atomic profile signup, target match, returning member, token hygiene at 320px");
      });
    } catch (e) {
      console.error("Join fixture failed",new URL(page.url()).pathname,(await page.locator("body").innerText()).slice(0,280));
      throw e;
    } finally { active=false; await page.close(); }
  }
  return {handle,run};
}
