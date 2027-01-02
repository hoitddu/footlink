// No outside services or clipboard. Exercise the real Next actions with one synthetic room.
import assert from "node:assert/strict";

export function createGroupOpsFixture(origin, matchId, onReserved) {
  const id = "00000000-0000-4000-8000-000000000070";
  const token = "a7".repeat(32);
  const calls = [];
  let link;
  function handle(req, reply) {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const params = JSON.parse(body);
      const { p_action: action } = params;
      if (action !== "list") calls.push(params);
      if (action === "create") {
        if (link && !link.revoked) return reply(400, { message: "CAPACITY" });
        link = { id, matchId: params.p_match, capacity: params.p_limit, joined: 0, remaining: params.p_limit, revoked: false,
          createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString() };
        onReserved(params.p_limit);
        return reply(200, { token, links: [link] });
      }
      if (action === "revoke" && params.p_id === id) {
        link = { ...link, revoked: true, remaining: 0 };
        onReserved(0);
      }
      reply(200, { links: link ? [link] : [] });
    });
  }

  async function exercise(page) {
    await page.goto(origin + "/ops");
    const panel = page.getByRole("region", { name: "단톡방 초대 링크" });
    const button = name => panel.getByRole("button", { name, exact: true });
    const create = button("단톡방 링크 만들기");
    await panel.locator("[name=match]").selectOption(matchId);
    assert.equal(await panel.locator("[name=limit] option").count(), 4);
    await panel.locator("[name=days]").selectOption("1");
    await create.click();
    assert.equal(calls.length, 0);
    await panel.getByRole("checkbox").check();
    await create.click();
    const note = panel.getByLabel("단톡방에 보낼 초대 문구");
    await note.waitFor();
    assert.deepEqual(calls, [{ p_action: "create", p_limit: 4, p_days: 1, p_match: matchId, p_id: null }]);
    const url = origin + "/join#" + token;
    const message = await note.inputValue();
    assert.equal(message.split("\n").at(-1), url);
    assert.equal(message.match(/https?:\/\//g).length, 1);
    assert.match(message, /따로 참가 신청/);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true, value: { writeText: async value => { window.copiedText = value; } },
      });
    });
    for (const [label, expected] of [["카톡 초대 문구 복사", message], ["링크만 복사", url]]) {
      await button(label).click();
      assert.equal(await page.evaluate(() => window.copiedText), expected);
    }
    assert.ok(!await page.evaluate(value =>
      [location.href, JSON.stringify(sessionStorage), JSON.stringify(localStorage)].some(s => s.includes(value)), token));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await button("초대장 닫기").click();
    await note.waitFor({ state: "detached" });
    await panel.getByText(/남은 정원이 없어요/).waitFor();
    await page.reload();
    await panel.getByText(/가입 0 \/ 4명/).waitFor();
    assert.ok(!(await page.content()).includes(token));
    await panel.getByText("이 링크만 중지", { exact: true }).click();
    await panel.getByRole("checkbox").check();
    await button("링크 중지 확인").click();
    await panel.getByText(/가입 0 \/ 4명 · 사용 중지/).waitFor();
    assert.deepEqual(calls[1], { p_action: "revoke", p_limit: null, p_days: null, p_match: null, p_id: id });
    await create.waitFor();
    assert.equal(await panel.locator("[name=limit] option").count(), 4);
    console.log("PASS operator group invite, fragment-only URL, copy controls, quota, aggregate list and scoped revocation");
  }
  let active = false;
  let members = 0;
  const decisions = [];
  let saved = null;
  let permissions = true;
  function signupStatus() {
    if (!active || !permissions) return "closed";
    if (members >= 100) return "full";
    return members + (link?.remaining ?? 0) >= 100 ? "reserved" : "open";
  }
  function direct(rpc, req, reply) {
    if (rpc === "launch_readiness") {
      return reply(200, {
        manual:saved ?? {account:false,game:false,contact:false,safety:false},
        automatic:{permissions,capacity:true,metrics:true,staff:true,incidents:true},
        checked_at:saved ? new Date().toISOString() : null,
      });
    }
    if (rpc === "beta_dashboard") {
      return reply(200, {
        verified_operators: 1, open_critical: 0,
        control:{seats:active?100:10,stage:active?100:0,pilot:false,recruiting:active,direct_release:active},
        checks:Object.fromEntries(["M01","S01","S02",...Array.from({length:15},(_,i)=>"P"+String(i+1).padStart(2,"0"))].map(k=>[k,"모의 확인"])),
        stats: { invited:members, reserved:link?.remaining ?? 0, supply_ready:false }, games:[], cases:[], cancellations:[], refunds:[],
      });
    }
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const params = JSON.parse(body);
      if (rpc === "save_launch_checks") {
        saved = Object.fromEntries(Object.entries(params).map(([key,value]) => [key.slice(2),value]));
        return reply(200,true);
      }
      decisions.push(params);
      if (rpc === "direct_open") {
        active = true;
        return reply(200,true);
      }
      if (params.p_action === "pause") {
        active = false;
        if (link) link = { ...link, remaining: 0, revoked: true };
        return reply(200,"ok");
      }
      reply(400,{message:"INVALID_ACTION"});
    });
  }

  async function launch(page) {
    await page.goto(origin + "/ops");
    const expectStatus = value => page.getByText(value, {exact:true}).filter({visible:true}).waitFor();
    const signup = page.getByRole("region", { name: "신규 가입 관리" });
    const card = signup.getByRole("region", { name: "출시 전 확인" });
    const approval = card.getByRole("button", { name:"가입 열기", exact:true });
    const pause = signup.getByRole("button", { name:"가입 닫기", exact:true });
    const save = card.getByRole("button", { name:"확인 내용 저장" });
    await expectStatus("가입 닫힘");
    await signup.getByText("가입 0 / 100명 · 초대 예약 0명 · 미예약 100명").waitFor();
    await signup.getByText(/경기 신청이나 모집을 시작할 때 카카오로 초대 코드 없이 가입할 수 있어요/).waitFor();
    assert.equal(await pause.count(),0);
    await card.getByText("저장 0 / 4").waitFor();
    await card.getByText(/자동 점검 8 \/ 8/).waitFor();
    assert.equal(await card.getByRole("checkbox").count(),4);
    assert.equal(await page.getByText(/필수 증빙|단계별 초대 기록|출시 승인 근거/).count(),0);
    assert.equal(await approval.count(),0);
    await card.locator("[name=account]").check();
    await save.click();
    await card.getByText("저장 1 / 4").waitFor();
    await page.reload();
    assert.equal(await card.locator("[name=account]").isChecked(), true);
    assert.deepEqual(saved,{account:true, game:false, contact:false, safety:false});
    for (const key of ["game","contact","safety"]) await card.locator("[name="+key+"]").check();
    assert.equal(await approval.count(),0);
    await save.click();
    await card.getByText("저장 4 / 4").waitFor();
    await approval.waitFor();
    await card.locator("[name=contact]").uncheck();
    await approval.waitFor({state:"detached"});
    await card.locator("[name=contact]").check();
    permissions = false;
    page.once("dialog", dialog => dialog.accept());
    await approval.click();
    await card.getByText(/출시 전 확인과 자동 점검을/).waitFor();
    await card.getByRole("button", {name:"다시 점검"}).click();
    await card.getByText(/자동 점검 7 \/ 8/).waitFor();
    assert.equal(await approval.count(),0);
    permissions = true;
    await card.getByRole("button", {name:"다시 점검"}).click();
    await approval.waitFor();
    page.once("dialog", async dialog => {
      assert.match(dialog.message(),/경기 신청이나 모집을 시작할 때 카카오로 초대 코드 없이 가입.+최대 100명/);
      await dialog.dismiss();
    });
    await approval.click();
    await expectStatus("가입 닫힘");
    assert.deepEqual(decisions,[]);
    page.once("dialog", dialog => dialog.accept());
    await approval.click();
    await expectStatus("바로 출시 · 가입 열림");
    assert.deepEqual(decisions,[{p_evidence:"운영자 네 항목 확인 및 자동 점검 통과"}]);
    await card.getByText("저장 4 / 4").waitFor();
    await pause.waitFor();
    assert.equal(await approval.count(),0);
    members = 99;
    await page.reload();
    await signup.getByText("가입 99 / 100명 · 초대 예약 0명 · 미예약 1명").waitFor();
    await expectStatus("바로 출시 · 가입 열림");
    members = 100;
    await page.reload();
    await signup.getByText("가입 100 / 100명 · 초대 예약 0명 · 미예약 0명").waitFor();
    await expectStatus("바로 출시 · 가입 마감 · 100명 도달");
    await pause.waitFor();
    assert.equal(await approval.count(),0);
    members = 0;
    await page.reload();
    const panel = page.getByRole("region", { name: "단톡방 초대 링크" });
    await panel.getByRole("button", { name:"단톡방 링크 만들기" }).waitFor();
    assert.equal(await panel.locator("[name=limit] option").count(), 100);
    assert.equal(await panel.locator("[name=limit]").inputValue(), "100");
    assert.equal(await panel.locator("[name=match]").inputValue(), "");
    await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name:"단톡방 링크 만들기" }).click();
    const message = await panel.getByLabel("단톡방에 보낼 초대 문구").inputValue();
    assert.match(message, /최대 100명/);
    assert.deepEqual(calls.at(-1), { p_action:"create", p_limit:100, p_days:3, p_match:null, p_id:null });
    await panel.getByRole("button", { name:"초대장 닫기" }).click();
    await panel.getByText(/가입 0 \/ 100명 · 잔여 100명/).waitFor();
    await panel.getByText(/남은 정원이 없어요/).waitFor();
    await expectStatus("바로 출시 · 일반 가입 마감 · 남은 자리 모두 예약됨");
    await signup.getByText("가입 0 / 100명 · 초대 예약 100명 · 미예약 0명").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const confirmation = signup.getByRole("checkbox", {name:/미사용 개인 코드와 단톡방·경기 가입 링크를 모두 만료/});
    await pause.click();
    assert.equal(await confirmation.evaluate(input => input.validity.valueMissing), true);
    assert.equal(decisions.length,1);
    await confirmation.check();
    await pause.click();
    await approval.waitFor();
    await expectStatus("가입 닫힘");
    await signup.getByText("가입 0 / 100명 · 초대 예약 0명 · 미예약 100명").waitFor();
    assert.equal(decisions[1].p_action,"pause");
    assert.equal(await panel.locator("[name=limit]").count(),0);
    page.once("dialog", dialog => dialog.accept());
    await approval.click();
    await expectStatus("바로 출시 · 가입 열림");
    await panel.getByText(/가입 0 \/ 100명 · 사용 중지/).waitFor();
    assert.deepEqual(decisions[2], decisions[0]);
    console.log("PASS solo operator launch, 100-member cap, reserved group link, pause and reopen, no legacy trial approvals, no fictitious games");
  }

  return { handle, exercise, direct, launch, signupStatus };
}
