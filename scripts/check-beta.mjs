// Manual, read-only entry check. Never runs on a timer or submits personal data.
import { chromium } from "playwright";
const url = new URL(process.argv[2] || "http://127.0.0.1:3100");
if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)))) {
  throw new Error("Provide only the approved HTTPS origin or local test origin.");
}
const browser = await chromium.launch({ executablePath: process.env.LOCAL_CHROMIUM || undefined });
let step = "첫 화면";
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, timezoneId: "Asia/Seoul" });
  page.setDefaultTimeout(12000);
  const start = Date.now();
  await page.goto(url.href, { waitUntil: "domcontentloaded" });
  await page.locator('[aria-busy="false"]').first().waitFor();
  if (await page.getByRole("button", { name: "다시 불러오기", exact: true }).isVisible()) throw new Error();
  const browse = page.getByRole("link", { name: /^(경기 찾기|전체 경기 보기)$/ });
  if (await browse.isVisible()) await browse.click();
  else if (await page.locator('main[data-invites-open="false"]').isVisible()) {
    // A closed pilot with no games offers a guided example instead of a dead end.
    await page.goto(new URL("/home",url).href);
  } else throw new Error();
  step = "경기 목록";
  const count = page.getByText(/^모집 중 [0-9]+건$/).filter({visible:true});
  await count.or(page.getByRole("heading", { name: /불러오지 못했어요/ })).first().waitFor();
  if (!await count.isVisible() || new URL(page.url()).origin !== url.origin) throw new Error();
  const demo = await page.getByText("미리보기용 예시 경기입니다.").filter({ visible: true }).isVisible();
  if (demo !== (process.argv[3] === "--demo")) {
    step = "데이터 환경 불일치";
    throw new Error();
  }
  console.log(new Date().toISOString(), "PASS", demo ? "데모" : "연결형", await count.innerText(), Date.now()-start, "ms");
} catch {
  console.error(new Date().toISOString(), "FAIL", step);
  process.exitCode = 1;
} finally {
  await browser.close();
}
