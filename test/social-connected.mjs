// Local integration test for the real Next routes and SDK. Never contacts an OAuth provider.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const user = {
  id: "00000000-0000-4000-8000-000000000090", email: "player@example.invalid",
  is_anonymous: false, email_confirmed_at: "2027-01-01T00:00:00Z",
  identities: [{ provider: "kakao" }], app_metadata: { providers: ["kakao"] }, user_metadata: {},
};
const access = [encode({alg:"HS256"}), encode({sub:user.id, exp:Math.floor(Date.now()/1000)+3600}), encode("test")].join(".");
export { user as socialUser, access as socialAccess };
const session = {
  user, access_token:access, refresh_token:"synthetic-local-refresh", expires_in:3600, token_type:"bearer",
  provider_token:"synthetic-provider-only", provider_refresh_token:"synthetic-provider-refresh",
};
let active = false;
let expectedChallenge;
let exchanges = 0;

export function socialFixture(req, reply, res) {
  if (!active) return false;
  if (req.url.startsWith("/auth/v1/authorize?")) {
    const params = new URL(req.url,"http://127.0.0.1:15422").searchParams;
    assert.equal(params.get("provider"), "kakao");
    assert.equal(params.get("redirect_to"), "http://127.0.0.1:3100/auth/callback");
    expectedChallenge = params.get("code_challenge");
    res.writeHead(302,{location:"http://127.0.0.1:3100/auth/callback?code=local-test"});
    res.end();
    return true;
  }
  if (req.url === "/auth/v1/user") {
    if (req.headers.authorization === "Bearer " + access) reply(200,user);
    else reply(200,{...user, is_anonymous:true, id:"00000000-0000-4000-8000-000000000099"});
    return true;
  }
  if (req.url !== "/auth/v1/token?grant_type=pkce") return false;
  exchanges++;
  let raw = "";
  req.on("data", chunk => { raw += chunk; });
  req.on("end", () => {
    const { code_verifier, auth_code } = JSON.parse(raw);
    assert.equal(createHash("sha256").update(code_verifier).digest("base64url"), expectedChallenge);
    if (auth_code === "rate-limit") return reply(429,{message:"private-rate-error"});
    if (auth_code === "unverified") return reply(200,{...session,user:{...user,email_confirmed_at:null}});
    if (auth_code === "wrong-provider") return reply(200,{...session,user:{...user,identities:[{provider:"google"}]}});
    if (auth_code !== "local-test") return reply(400,{message:"private-provider-error"});
    reply(200, session);
  });
  return true;
}

export async function checkSocial(app, api) {
  assert.equal(app, "http://127.0.0.1:3100");
  assert.equal(api, "http://127.0.0.1:15422");
  const start = (returnTo="/join", provider="kakao", origin=app, cookie="") => fetch(app+"/auth/start", {
    method:"POST", body:new URLSearchParams({provider,returnTo}), headers:{origin,cookie}, redirect:"manual",
  });
  const location = response => {
    assert.equal(response.status,303);
    assert.match(response.headers.get("cache-control"),/no-store/);
    assert.equal(response.headers.get("referrer-policy"),"no-referrer");
    return new URL(response.headers.get("location"));
  };
  const path = response => {
    const target = location(response);
    assert.equal(target.origin,app);
    assert.equal(target.hash,"");
    return target.pathname + target.search;
  };
  async function begin(next, provider="kakao") {
    const response = await start(next, provider);
    const url = location(response);
    assert.equal(url.origin,api);
    assert.equal(url.pathname,"/auth/v1/authorize");
    assert.equal(url.searchParams.get("provider"),provider);
    assert.equal(url.searchParams.get("redirect_to"), app+"/auth/callback");
    assert.equal(url.searchParams.get("code_challenge_method"),"s256");
    expectedChallenge = url.searchParams.get("code_challenge");
    assert.ok(expectedChallenge);
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length,2);
    assert.ok(cookies.every(cookie => /HttpOnly/i.test(cookie) && /SameSite=lax/i.test(cookie)));
    return cookies.map(cookie => cookie.split(";")[0]).join("; ");
  }
  const finish = (cookie, query="code=local-test") =>
    fetch(app+"/auth/callback?"+query,{headers:{cookie}, redirect:"manual"});
  active = true;
  try {
    assert.equal((await start("/join","kakao","https://example.invalid")).status,403);
    assert.equal(path(await start("/join","github")),"/join?social=failed");
    assert.equal(path(await finish("")),"/account?social=failed");
    assert.equal(path(await finish(await begin("/join","google"),"error=access_denied&error_description=private")),"/join?social=cancelled");
    const matchSignup = "/signup?returnTo=%2Fmatch%2F10101010-1010-1010-1010-101010101010";
    assert.equal(path(await finish(await begin(matchSignup),"error=access_denied")),matchSignup+"&social=cancelled");
    for (const badPath of ["/signup", "/signup?returnTo=%2Fprofile", "/signup?returnTo=%2Fhome", "/signup?returnTo=%2F%2Fexample.invalid", "/signup?returnTo=%2Fops",
      matchSignup+"&extra=value", matchSignup+"%23invite%3Duntrusted", "/signup?returnTo=%2Fmatch%2Finvalid"]) {
      assert.equal(path(await finish(await begin(badPath),"error=access_denied")),"/account?social=cancelled");
    }
    const guest = "sb-127-auth-token=base64-"+encode({...session,access_token:"anonymous",expires_at:Math.floor(Date.now()/1000)+3600});
    assert.equal(path(await start("/join","kakao",app,guest)),"/join?social=session");
    assert.equal(path(await finish(await begin("/join")+"; "+guest)),"/join?social=session");
    assert.equal(exchanges,0);
    for (const [query, reason] of [["rate-limit","busy"],["bad-code","failed"],["unverified","email"],["wrong-provider","failed"]]) {
      const response = await finish(await begin(), "code="+query);
      assert.equal(path(response),"/join?social="+reason);
      assert.ok(response.headers.getSetCookie().every(cookie => !cookie.startsWith("sb-127-auth-token=")));
    }
    for (const [requested, expected] of [["//example.invalid/private","/account"],["/match/local","/match/local"],["/join","/join"]]) {
      const response = await finish(await begin(requested));
      assert.equal(path(response),expected);
      const cookies = response.headers.getSetCookie();
      assert.ok(cookies.filter(cookie => cookie.startsWith("fl-social-")).every(cookie => /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(cookie)));
      const value = cookies.find(cookie => cookie.startsWith("sb-127-auth-token=base64-"));
      assert.ok(value,"expected a real Supabase session cookie");
      const data = JSON.parse(Buffer.from(value.split("base64-")[1].split(";")[0],"base64url").toString());
      assert.equal(data.user.id,user.id);
      assert.ok(!data.provider_token && !data.provider_refresh_token);
    }
    assert.equal(exchanges,7);
    for (const [signup, expected] of [["/signup", "/account"], [matchSignup, matchSignup], ["/signup?returnTo=%2Fcreate", "/signup?returnTo=%2Fcreate"]]) {
      assert.equal(path(await finish(await begin(signup))),expected);
    }
    assert.equal(exchanges,10);
    console.log("PASS social login origin, PKCE, account preservation, consent cancellation, verified identity and token isolation");
  } finally {
    active = false;
  }
}

export async function checkSocialBrowser(browser, app, api) {
  assert.equal(app, "http://127.0.0.1:3100");
  assert.equal(api, "http://127.0.0.1:15422");
  const page = await browser.newPage({
    viewport:{width:320,height:750}, serviceWorkers:"block", userAgent:"Mozilla/5.0 (iPhone) KAKAOTALK",
  });
  page.setDefaultTimeout(10000);
  await page.route("**/*", route => [app,api].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  active = true;
  try {
    await page.goto(app+"/account?social=busy");
    await page.getByRole("region",{name:"간편 로그인"}).getByText(/로그인 요청이 몰렸어요/).waitFor();
    await page.goto(app+"/account?social=cancelled");
    await page.getByRole("region",{name:"간편 로그인"}).getByText(/로그인을 취소했어요/).waitFor();
    await page.getByRole("button",{name:"로그인 링크 복사"}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Google로 계속하기"}).count(),0);
    await page.getByRole("button",{name:"카카오로 계속하기"}).click();
    await page.getByRole("heading",{name:"이메일 연결 완료"}).waitFor();
    assert.ok((await page.locator("body").innerText()).includes(user.email));
    const url = new URL(page.url());
    assert.equal(url.pathname,"/account");
    assert.equal(url.search,"");
    assert.equal(url.hash,"");
    assert.ok(!(await page.context().cookies()).some(cookie => cookie.name.startsWith("fl-social-")));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log("PASS simulated Kakao in-app login, browser round trip, Google fallback, no leftover PKCE cookies");
  } finally {
    active = false;
    await page.close();
  }
}

export async function withSocialFixture(fn) {
  active = true;
  try {
    return await fn();
  } finally {
    active = false;
  }
}
