import { expect, test } from "@playwright/test";
import { safetyTarget } from "@/lib/safety-target";

const origin = "http://127.0.0.1:3100";
const night = "/match/match-suwon-gwanggyo-night";
test.use({ timezoneId: "Asia/Seoul", viewport: { width: 320, height: 640 } });

test("safety subjects must be related and cannot echo contact details", () => {
  const game = { id: "game", creator_profile_id: "host", title: "체험 https://example.invalid", start_at: "2027-01-01T11:00:00Z" };
  const applicant = { id: "guest", nickname: "０１０１２３４５６７８" };
  expect(safetyTarget("host", game, applicant, false)).toBeNull();
  expect(safetyTarget("guest", game, applicant, true)).toBeNull();
  expect(safetyTarget("other", game, applicant, true)).toBeNull();
  expect(safetyTarget("host", game, applicant, true)).toMatchObject({
    title: "경기명 비공개", nickname: "닉네임 비공개", role: "신청자",
  });
});

test("browser back and reload keep free indoor games and sort, then reset removes filters", async ({ page }) => {
  await page.goto(origin + "/home");
  const games = page.getByRole("article");
  const sort = page.getByRole("combobox", { name: "경기 정렬" });
  await expect(games).toHaveCount(5);
  await sort.selectOption("fee");
  await page.getByRole("button", { name: "상세 필터" }).click();
  const sheet = page.getByRole("dialog", { name: "상세 필터" });
  await sheet.getByRole("button", { name: "무료" }).click();
  await sheet.getByRole("button", { name: "실내" }).click();
  await sheet.getByRole("button", { name: "경기 1건 보기" }).click();
  await expect(games).toHaveCount(1);
  await games.first().click();
  await expect(page.getByRole("heading", { name: "경기 상세" })).toBeVisible();
  await page.goBack();
  await expect(games).toHaveCount(1);
  await expect(games).toContainText("화서 실내 풋살장");
  await expect(sort).toHaveValue("fee");
  await page.reload();
  await expect(games).toHaveCount(1);
  await expect(sort).toHaveValue("fee");
  await page.getByRole("button", { name: /상세 필터 해제/ }).click();
  await expect(games).toHaveCount(5);
  await expect(page).not.toHaveURL(/maxFee|setting/);
});

test("both safety forms identify the host and failed validation keeps the report draft", async ({ page }) => {
  await page.goto(origin + night);
  await page.getByRole("link", { name: "신고·차단" }).click();
  const report = page.locator("section").filter({ has: page.getByRole("heading", { name: "운영자에게 신고" }) }).last();
  const block = page.locator("details").filter({ hasText: "상대방 차단" });
  await block.locator("summary").press("Enter");
  for (const form of [report, block]) {
    await expect(form).toContainText("모집자 도현캡틴");
    await expect(form).toContainText("광교 호수 풋살파크");
    await expect(form).toContainText("20:00");
  }
  const reason = page.getByLabel("사유");
  const note = page.getByLabel("발생한 일");
  const draft = "신고할 내용과 잘못 포함된 링크 https://example.invalid";
  await reason.selectOption("privacy");
  await note.fill(draft);
  await page.getByRole("button", { name: "신고 접수하기" }).click();
  await expect(report.getByRole("alert")).toContainText("연락처나 링크 없이");
  await expect(reason).toHaveValue("privacy");
  await expect(note).toHaveValue(draft);
  await note.fill("예시 상황을 확인해 주세요.");
  await page.getByRole("button", { name: "신고 접수하기" }).click();
  await expect(report.getByRole("status")).toContainText("연습이 끝났어요");
  await expect(note).toHaveValue("");
  await page.getByRole("link", { name: "경기 상세로 돌아가기" }).click();
  await expect(page).toHaveURL(origin + night);
});

test("a host sees their applicant and an unrelated profile cannot replace the target", async ({ page }) => {
  await page.goto(origin + "/profile");
  await page.getByRole("button", { name: /준서팀장/ }).click();
  await expect(page.getByRole("textbox", { name: "닉네임", exact: true })).toHaveValue("준서팀장");
  const route = origin + "/safety?from=activity&match=match-suwon-ingye-urgent&target=";
  await page.goto(route + "profile-minho&nickname=fake");
  await expect(page.getByText("신청자 민호FC").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "내 활동으로 돌아가기" })).toBeVisible();
  await page.goto(route + "profile-yuna");
  await expect(page.getByText("신고·차단 대상을 확인할 수 없어요").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "신고 접수하기" })).toHaveCount(0);
});

test("review returns keyboard focus and keeps actions below the disclosure at 200% text", async ({ page }) => {
  await page.goto(origin + night);
  const open = page.getByRole("button", { name: "참여 요청", exact: true });
  await expect(open).toBeEnabled();
  await open.press("Enter");
  const review = page.getByRole("dialog", { name: "참여 내용 확인" });
  await expect(review).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await page.addStyleTag({ content: "html {font-size:200% !important}" });
  await open.press("Enter");
  const submit = review.getByRole("button", { name: "참여 요청 보내기" });
  for (const [width, height] of [[320, 640], [640, 320]]) {
    await page.setViewportSize({ width, height });
    await expect(review).toBeVisible();
    await review.evaluate(el => { el.scrollTop = 0; });
    const notice = await review.getByText(/모집자가 수락하면 참석이 확정됩니다/).boundingBox();
    expect((await submit.boundingBox())!.y).toBeGreaterThanOrEqual(notice!.y + notice!.height);
    expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await review.getByRole("button", { name: "취소" }).press("Enter");
  await expect(open).toBeFocused();
});
