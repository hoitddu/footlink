// An external, bounded production check. No provider credentials, no group token and no signup.
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
const site = "https://footlink-gray.vercel.app";

export async function probe(request = fetch) {
  const routes = [
    ["/join", async res => (await res.text()).includes("풋링크 초대장")],
    ["/api/entry-ticket", async res => {
      const ticket = await res.json();
      return ticket?.access === "guest" && typeof ticket.invitesOpen === "boolean" &&
        Number.isFinite(ticket.asOf) && Math.abs(Date.now()-ticket.asOf)<120_000 &&
        (ticket.match === null || typeof ticket.match?.id === "string");
    }],
  ];
  return (await Promise.all(routes.map(async ([route, valid]) => {
    try {
      const res = await request(site + route,{method:"GET",cache:"no-store",redirect:"error",
        credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(9000)});
      if (res.status === 200 && await valid(res)) return null;
    } catch { /* Don't forward response bodies or provider errors. */ }
    return route;
  }))).filter(Boolean);
}

export async function watch(rounds, { check = probe, pause = sleep, log = console.log } = {}) {
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 60) throw Error("Invalid launch watch duration");
  for (let i=0;i<rounds;i++) {
    const started=Date.now();
    const failures=await check();
    if (failures.length) {
      log(new Date().toISOString(), "WARN", failures.join(" "));
      await pause(10_000);
      const retry=await check();
      if (retry.length) {
        log(new Date().toISOString(), "FAIL", retry.join(" "), "운영자 확인 필요");
        return false;
      }
      log(new Date().toISOString(), "RECOVERED");
    } else log(new Date().toISOString(), "OK");
    if (i+1<rounds) await pause(Math.max(0,60_000-(Date.now()-started)));
  }
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!await watch(process.argv[2] === "--hour" ? 60 : 1)) process.exitCode=1;
}
