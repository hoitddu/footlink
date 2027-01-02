import { expect, test } from "@playwright/test";
import { describeDecision } from "@/components/activity/activity-decision";
import { createDemoSeed, DEMO_STORAGE_KEY } from "@/lib/demo-state/seed";
import {
  cancelEntireMatch, cancelMatch, cancelParticipationConfirmation, confirmParticipation,
  createMatch, reopenMatch, requestCancellation, submitParticipation, switchProfile,
} from "@/lib/demo-state/store";
import { matchSummary, nextTicket } from "@/lib/entry-ticket";
import { canReopen, hasRoleSpace, roleSummary } from "@/lib/recruitment";
import { recruitmentCopy } from "@/lib/recruitment-copy";
import type { CreateMatchInput, RequestRole } from "@/lib/types";

const origin = "http://127.0.0.1:3100";

function dualRecruitment() {
  const seed = createDemoSeed();
  const draft: CreateMatchInput = {
    title: "연습 풋살장", address: "경기도 화성시 동탄구 연습로 1", region_slug: "hwaseong",
    lat: 37.20, lng: 127.09, mode: "solo", listing_type: "mercenary", sport_type: "futsal",
    futsal_format: "5vs5", skill_level: "mid", position_targets: ["goalkeeper"],
    position_slots: { goalkeeper: 1 }, total_slots: 1, remaining_slots: 1,
    start_at: new Date(Date.now() + 3600000).toISOString(), duration_minutes: 120,
    min_group_size: 1, max_group_size: 1, fee: 0, team_fee: 50000, note: "테스트 메모",
    contact_type: "openchat", contact_link: "https://open.kakao.com/o/demoRoom",
  };
  const created = createMatch(seed, draft);
  const players = seed.profiles.map(row => row.id).filter(id => id !== seed.currentProfileId);
  return { ...created, host: seed.currentProfileId, players };
}

test("one team, one goalkeeper and no duplicate allocation after an approved cancellation", () => {
  const game = dualRecruitment();
  const matchId = game.match.id;
  let state = game.state;
  const apply = (i: number, requestRole: RequestRole | null) =>
    submitParticipation(switchProfile(state, game.players[i]), { matchId, requestRole, requestedCount: 1, message: "" });
  expect(() => apply(0, null)).toThrow();
  expect(() => apply(0, "field")).toThrow();
  const ids: string[] = [];
  for (const role of ["goalkeeper", "team", "goalkeeper"] as const) {
    const pending = apply(ids.length, role);
    ids.push(pending.request.id);
    state = switchProfile(pending.state, game.host);
  }
  state = confirmParticipation(state, ids[0]).state;
  const partial = state.matches[0];
  expect(partial).toMatchObject({ remaining_slots: 0, team_remaining: true, status: "open" });
  expect(roleSummary(partial)).toContain("마감");
  expect(state.participationRequests.find(r => r.id === ids[2])?.status).toBe("expired");
  expect(hasRoleSpace(partial, "team")).toBe(true);
  expect(matchSummary(nextTicket([partial], Date.now())!)).toContain("팀당 50,000원");
  expect(recruitmentCopy(partial, origin)).not.toContain("무료");
  state = confirmParticipation(state, ids[1]).state;
  expect(state.matches[0]).toMatchObject({ status: "matched", team_remaining: false });
  expect(() => reopenMatch(state, matchId)).toThrow();
  const requested = requestCancellation(switchProfile(state, game.players[0]), ids[0]);
  state = cancelParticipationConfirmation(switchProfile(requested.state, game.host), ids[0]).state;
  expect(state.matches[0]).toMatchObject({
    status: "open", id: matchId, remaining_slots: 1, team_remaining: false, position_remaining: { goalkeeper: 1 },
  });
  expect(() => cancelParticipationConfirmation(state, ids[0])).toThrow();
  expect(recruitmentCopy(state.matches[0], origin)).not.toContain("상대팀");
});

test("only the host can reopen a future manual closure on its original public URL", () => {
  const { state, match, players } = dualRecruitment();
  const closed = cancelMatch(state, match.id);
  const action = { kind: "reopen", targetId: match.id } as const;
  expect(describeDecision(closed.state, action)).toBeTruthy();
  const guest = switchProfile(closed.state, players[0]);
  expect(describeDecision(guest, action)).toBeNull();
  expect(() => reopenMatch(guest, match.id)).toThrow();
  expect(canReopen({ ...closed.match, on_hold: true }, Date.now())).toBe(false);
  expect(canReopen(closed.match, Date.parse(match.start_at))).toBe(false);
  expect(recruitmentCopy(closed.match, origin)).toBe("");
  const reopened = reopenMatch(closed.state, match.id);
  expect(reopened.match.id).toBe(match.id);
  const text = recruitmentCopy(reopened.match, origin + "/join?code=private#token");
  for (const visible of ["화성", "골키퍼", "1인 무료", "팀당 50,000원", origin + "/match/" + match.id]) {
    expect(text).toContain(visible);
  }
  for (const hidden of [match.contact_link, match.note, match.creator_profile_id, "private", "#token"]) {
    expect(text).not.toContain(hidden);
  }
  expect(() => reopenMatch(cancelEntireMatch(reopened.state, match.id).state, match.id)).toThrow();
});

test("mobile team application requires an explicit choice and shares a public recruitment post", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { state, players, match } = dualRecruitment();
  match.id = "match-suwon-gwanggyo-night";
  state.matches = [match];
  state.participationRequests = [];
  await page.addInitScript(({ key, seed }) => {
    localStorage.setItem(key, seed);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw Error("denied"); } } });
  }, { key: DEMO_STORAGE_KEY, seed: JSON.stringify(switchProfile(state, players[0])) });
  await page.goto(origin + "/match/" + match.id + "?via=share#private");
  await expect(page.getByText("연습 풋살장").first()).toBeVisible();
  await page.getByRole("button", { name: "카톡 모집글 복사" }).click();
  const post = await page.getByLabel("카톡 모집글", { exact: true }).inputValue();
  expect(post).toContain("상대팀 1팀");
  expect(post).not.toContain("private");
  await page.getByRole("button", { name: "참여 요청", exact: true }).click();
  const review = page.getByRole("dialog", { name: "참여 내용 확인" });
  const send = review.getByRole("button", { name: "참여 요청 보내기" });
  await expect(send).toBeDisabled();
  await review.getByRole("button", { name: "상대팀 대표" }).click();
  await expect(review).toContainText("50,000원");
  await expect(review).not.toContainText("1인 참가비");
  expect(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await send.click();
  await expect(page.getByText("참여 요청을 전송했어요")).toBeVisible();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).participationRequests[0]?.request_role, DEMO_STORAGE_KEY)).toBe("team");
});
