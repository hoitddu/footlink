// Strictly loopback-only. The three browser contexts share no cookies or storage.
// The mailboxes, responses, IDs and OTP are synthetic and never reach a provider.
import assert from "node:assert/strict";

export function createRecoveryFixture(appOrigin, apiOrigin, fixture) {
  for (const origin of [appOrigin, apiOrigin]) assert.equal(new URL(origin).hostname,"127.0.0.1");
  const owner = "00000000-0000-4000-8000-000000001501";
  const profileId = "00000000-0000-4000-8000-000000001502";
  const requestId = "00000000-0000-4000-8000-000000001503";
  const second = "00000000-0000-4000-8000-000000001504";
  const mailbox = "player@example.invalid";
  const otherMailbox = "other@example.invalid";
  const code = "LOCALTEST0000001";
  let active = false;
  let redeemed = false;
  let profile;
  let request;
  let applications = 0;
  let pendingEmail;
  let verifications = 0;
  let sent = 0;
  let signups = 0;

  const player = { id:owner, is_anonymous:true, aud:"authenticated", role:"authenticated", app_metadata:{}, user_metadata:{} };
  const session = (user, token) => ({
    user, access_token:token, refresh_token:"test-refresh-"+token,
    token_type:"bearer", expires_in:3600, expires_at:Math.trunc(Date.now()/1000)+3600,
  });
  async function handle(req,path,reply) {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const auth = req.headers.authorization;
    const other = auth==="Bearer synthetic-other";
    const member = auth==="Bearer synthetic-owner";
    const who = other ? { ...player,id:second,email:otherMailbox } : player;
    const signedIn = member || other || auth==="Bearer synthetic-guest";
    if (path==="/auth/v1/signup") {
      signups++;
      return reply(200,session(player,"synthetic-guest"));
    }
    if (path==="/auth/v1/user" && req.method==="PUT") {
      if (auth!=="Bearer synthetic-guest" || body.email!==mailbox) return reply(400,{});
      sent++;
      pendingEmail = mailbox;
      player.new_email = mailbox;
      return reply(200,player);
    }
    if (path==="/auth/v1/user") return signedIn ? reply(200,who) : reply(401,{});
    if (path==="/auth/v1/otp") {
      if (body.email==="blocked@example.invalid") return reply(403,{error_code:"email_address_not_authorized",message:"provider-only"});
      if (body.email==="limited@example.invalid") return reply(429,{error_code:"over_email_send_rate_limit",message:"provider-only"});
      if (body.create_user !== false || ![mailbox,otherMailbox].includes(body.email)) return reply(400,{});
      sent++;
      pendingEmail = body.email;
      return reply(200,{});
    }
    if (path==="/auth/v1/verify") {
      if (body.token!=="234567" || body.email!==pendingEmail ||
          body.type!==(player.is_anonymous ? "email_change":"email")) return reply(403,{error_code:"otp_expired",message:"invalid test OTP"});
      verifications++;
      pendingEmail = null;
      delete player.new_email;
      Object.assign(player,{is_anonymous:false,email:mailbox,email_confirmed_at:new Date().toISOString()});
      return body.email===mailbox ? reply(200,session(player,"synthetic-owner"))
        : reply(200,session({...player,id:second,email:otherMailbox},"synthetic-other"));
    }
    if (path==="/rest/v1/matches") return reply(200,[fixture]);
    if (path==="/rest/v1/profiles") {
      if (req.method==="POST") {
        if (!member || body.auth_user_id!==owner || !body.nickname) return reply(403,{});
        profile = {...body,id:profileId,role:"player"};
        return reply(200,profile);
      }
      return reply(200,member && profile ? [profile]:[]);
    }
    if (path==="/rest/v1/match_requests") {
      if (!member || !request) return reply(200,[]);
      return reply(200,req.headers.accept?.includes("vnd.pgrst.object") ? request : [request]);
    }
    const rpc = path.split("/").pop();
    if (rpc==="beta_invites_open") return reply(200,!redeemed);
    if (rpc==="beta_status") return reply(200,{
      enrolled:member && redeemed, suspended:false, operator:false, recovery:signedIn && !other && redeemed && !member,
    });
    if (rpc==="beta_enroll") {
      if (redeemed || !signedIn || body.p_adult!==true || body.p_consent!==true || body.p_sharing!==true || body.p_code!==code ||
          body.p_consent_version!=="2027-01-01.v2") return reply(200,false);
      redeemed = true;
      return reply(200,true);
    }
    if (rpc==="apply_to_match") {
      if (!member || !profile || body.p_match_id!==fixture.id || body.p_terms_version!==1) return reply(403,{});
      applications++;
      request = {id:requestId,requester_profile_id:profile.id,host_profile_id:fixture.creator_profile_id,
        match_id:fixture.id,status:"pending",requested_count:1,entry_channel:"phone",created_at:new Date().toISOString(),single_step:true};
      return reply(200,requestId);
    }
    if (["beta_profiles","beta_hidden_hosts","beta_alerts"].includes(rpc)) return reply(200,[]);
    return reply(200,false);
  }

  async function exercise(browser) {
    active = true;
    const matchUrl = appOrigin+"/match/"+fixture.id;
    const button = (page,name) => page.getByRole("button",{name,exact:true});
    const link = (page,name) => page.getByRole("link",{name,exact:true});
    for (const [index,email] of [mailbox,mailbox,otherMailbox].entries()) {
      const page = await browser.newPage({ viewport:{ width:375, height:812 },timezoneId:"Asia/Seoul",serviceWorkers:"block" });
      await page.route("**/*",route => [appOrigin,apiOrigin].includes(new URL(route.request().url()).origin)
        ? route.continue() : route.abort());
      page.setDefaultTimeout(10000);
      try {
        if (index===2) await page.clock.install();
        await page.goto(matchUrl);
        await button(page,"참여 요청").click();
        if (index===0) {
          await page.getByLabel("초대 코드",{exact:true}).fill(code);
          for (const name of ["adult","consent","sharing"]) await page.locator("[name="+name+"]").check();
          await button(page,"초대 확인하고 계속하기").click();
          await link(page,"이메일 인증하고 돌아오기").click();
        } else {
          await link(page,"기존 회원 로그인").click();
        }
        const address = page.getByRole("textbox",{name:"내 이메일",exact:true});
        if (index===2) {
          await address.fill("blocked@example.invalid");
          await button(page,"인증번호 받기").click();
          await page.getByText(/메일 발송 설정 확인/).waitFor();
          await address.fill("limited@example.invalid");
          await button(page,"인증번호 받기").click();
          await page.getByText(/인증 요청 한도/).waitFor();
          assert.ok(!(await page.content()).includes("provider-only"));
          assert.ok(await page.getByRole("button",{name:/인증번호 다시 받기/}).isDisabled());
          assert.equal(sent,2);
          await page.clock.fastForward(61_000);
        }
        await address.fill(email);
        await button(page,"인증번호 받기").click();
        const otp = page.locator("[name=otp]:visible");
        const confirm = button(page,index===0 ? "이메일 연결 완료하기":"로그인하기");
        await otp.waitFor();
        const resend = page.getByRole("button",{name:/인증번호 다시 받기 \(\d+초\)/});
        await resend.waitFor();
        assert.ok(await resend.isDisabled());
        assert.match(await page.evaluate(() => localStorage.getItem("footlink:otp-until")), /^\d+$/);
        if (index===0) {
          await page.reload();
          await otp.waitFor();
          assert.equal(await address.inputValue(),email);
          await resend.waitFor();
          assert.ok(await resend.isDisabled());
          await otp.fill("999999");
          await confirm.click();
          await page.getByText(/인증번호가 맞지 않거나/).waitFor();
          assert.equal(applications,0);
          assert.equal(profile,undefined);
        } else if (index===1) {
          await page.reload();
          await resend.waitFor();
          await address.fill(email);
          await button(page,"이미 받은 인증번호 입력").click();
        }
        assert.equal(sent,index+1);
        await otp.fill("234567");
        await confirm.click();
        await page.waitForURL(matchUrl);
        if (index===0) {
          assert.equal(applications,0);
          await button(page,"참여 요청").click();
          await page.getByLabel("닉네임",{exact:true}).fill("가상복구선수");
          await button(page,"저장하고 계속하기").click();
          await button(page,"참여 요청 보내기").click();
          await page.getByText("참여 요청을 전송했어요",{exact:true}).waitFor();
        } else if (index===1) {
          const saved = link(page,"내 참여 보기");
          await saved.waitFor();
          assert.ok((await saved.getAttribute("href")).includes(requestId));
        } else {
          await button(page,"참여 요청").waitFor();
          for (const privateValue of [requestId,profileId,"가상복구선수",mailbox]) {
            assert.ok(!(await page.content()).includes(privateValue));
          }
        }
      } finally {
        await page.close();
      }
    }
    assert.equal(verifications,3);
    assert.equal(applications,1);
    assert.equal(signups,1);
    assert.equal(sent,3);
    active = false;
    console.log("PASS synthetic OTP, reload without resend, cooldown, expired OTP, one signup, one submission, browser recovery and separate account isolation");
  }
  return { get active() { return active; }, handle, exercise };
}
