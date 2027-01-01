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
        if (link) return reply(400, { message: "CAPACITY" });
        link = { id, matchId, capacity: 4, joined: 0, remaining: 4, revoked: false,
          createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString() };
        onReserved(4);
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
  const decisions = [];
  function direct(rpc, req, reply) {
    if (rpc === "beta_dashboard") {
      return reply(200, {
        verified_operators: 2, open_critical: 0,
        control:{seats:active?30:10,stage:active?30:0,pilot:false,recruiting:active,direct_release:active},
        checks:Object.fromEntries(["M01","S01","S02",...Array.from({length:15},(_,i)=>"P"+String(i+1).padStart(2,"0"))].map(k=>[k,"모의 확인"])),
        stats: { invited:0, reserved:0, supply_ready:false }, games:[], cases:[], cancellations:[], refunds:[],
      });
    }
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const params = JSON.parse(body);
      decisions.push(params);
      if (rpc === "direct_open") {
        active = true;
        return reply(200,true);
      }
      if (params.p_action === "pause") {
        active = false;
        return reply(200,"ok");
      }
      reply(400,{message:"INVALID_ACTION"});
    });
  }

  async function launch(page) {
    await page.goto(origin + "/ops");
    const approval = page.getByRole("button", { name:"바로 출시 승인하고 초대 열기" });
    const form = page.locator("form").filter({has:approval});
    await form.getByRole("checkbox").check();
    await form.getByLabel("출시 승인 근거").fill("격리 환경 승인");
    await approval.click();
    await page.getByText("바로 출시 · 초대 진행 중").filter({visible:true}).waitFor();
    assert.deepEqual(decisions,[{p_evidence:"격리 환경 승인"}]);
    await page.getByText("필수 증빙 18 / 18").filter({visible:true}).waitFor();
    const panel = page.getByRole("region", { name: "단톡방 초대 링크" });
    await panel.getByRole("button", { name:"단톡방 링크 만들기" }).waitFor();
    assert.equal(await panel.locator("[name=limit] option").count(), 30);
    assert.equal(await panel.locator("[name=match]").inputValue(), "");
    await page.getByText("모든 신규 초대 중지", { exact:true }).filter({visible:true}).click();
    const pause = page.getByRole("button", { name:"신규 초대 중지", exact:true });
    await page.locator("form").filter({has:pause}).getByRole("checkbox").check();
    await pause.click();
    await approval.waitFor();
    assert.equal(decisions[1].p_action,"pause");
    assert.equal(await panel.locator("[name=limit]").count(),0);
    console.log("PASS direct operator opening and pause, no legacy trial approvals, no fictitious games");
  }

  return { handle, exercise, direct, launch };
}
