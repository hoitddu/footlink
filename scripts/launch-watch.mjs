// An external, bounded production check. No provider credentials, no group token and no signup.
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
const site = "https://footlink-gray.vercel.app";

// Next embeds page copy in scripts even when the corresponding controls aren't rendered.
// Check the server markup only. Never execute scripts or log any part of a response.
function markup(html) {
  return html.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
}

function kakaoButton(html) {
  const inactive = /\s(?:disabled|hidden|inert)(?:\s|=|$)|\saria-(?:disabled|hidden)=["']true["']/i;
  for (const [,form,body] of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    if (inactive.test(form) || !/\saction=["']\/auth\/start["']/i.test(form) || !/\smethod=["']post["']/i.test(form)) continue;
    if (!/<input\b(?=[^>]*\sname=["']provider["'])(?=[^>]*\svalue=["']kakao["'])[^>]*>/i.test(body)) continue;
    const button = body.match(/<button\b([^>]*)>\s*카카오로 계속하기\s*<\/button>/i);
    if (button && !inactive.test(button[1])) return true;
  }
  return /<nav\b[^>]*\saria-label=["']계정 안내["']/i.test(html) ? false : null;
}

function notice(html) {
  const published = ["운영 및 개인정보 보호 책임자", "항목별 보관 기간과 파기 방법", "처리 위탁", "국외 처리"]
    .every(label => html.includes(">" + label + " · "));
  const pending = html.includes(">필수 안내를 게시하기 전에는 신규 초대를 받지 않습니다.");
  return published === pending ? null : published;
}

function invitationStatus(ticket) {
  if (ticket?.access === "guest" && typeof ticket.invitesOpen === "boolean" &&
      Number.isFinite(ticket.asOf) && Math.abs(Date.now()-ticket.asOf)<120_000 &&
      (ticket.match === null || typeof ticket.match?.id === "string")) return ticket.invitesOpen;
  return null;
}

function label(state, yes, no) {
  return state === true ? yes : state === false ? no : "확인 불가";
}

export async function probe(request = fetch, { startup = false, log } = {}) {
  async function read(route, inspect) {
    try {
      const res = await request(site + route,{method:"GET",cache:"no-store",redirect:"error",
        credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(9000)});
      if (res.status === 200) return inspect(route === "/api/entry-ticket" ? await res.json() : markup(await res.text()));
    } catch { /* Never forward provider errors or personal information. */ }
    return null;
  }
  // Sample settings only at startup. Reuse the feed request for every invitation status.
  const [join, open, policy, kakao] = await Promise.all([
    read("/join", html => html.includes("풋링크 초대장")),
    read("/api/entry-ticket", invitationStatus),
    startup && read("/privacy", notice),
    startup && read("/account", kakaoButton),
  ]);
  if (startup) log?.(new Date().toISOString(), "SETUP",
    "개인정보 안내", label(policy,"게시","준비 중"), "· 카카오 버튼", label(kakao,"있음","없음"),
    "· 실제 로그인과 가입은 별도 확인");
  log?.(new Date().toISOString(), "INVITES", "신규 초대", label(open,"열림","닫힘"));
  const failures = [];
  if (!join) failures.push("/join");
  if (open === null) failures.push("/api/entry-ticket");
  return failures;
}

export async function watch(rounds, { request = fetch, check = probe, pause = sleep, log = console.log } = {}) {
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 60) throw Error("Invalid launch watch duration");
  for (let i=0;i<rounds;i++) {
    const started=Date.now();
    const failures=await check(request, {startup:i===0, log});
    if (failures.length) {
      log(new Date().toISOString(), "WARN", failures.join(" "));
      await pause(10_000);
      const retry=await check(request, {log});
      if (retry.length) {
        log(new Date().toISOString(), "FAIL", retry.join(" "), "운영자 확인 필요");
        return false;
      }
      log(new Date().toISOString(), "RECOVERED", "초대 화면과 경기 API 응답 정상");
    } else log(new Date().toISOString(), "OK", "초대 화면과 경기 API 응답 정상");
    if (i+1<rounds) await pause(Math.max(0,60_000-(Date.now()-started)));
  }
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!await watch(process.argv[2] === "--hour" ? 60 : 1)) process.exitCode=1;
}
