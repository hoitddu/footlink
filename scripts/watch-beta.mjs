// Explicitly started, external read-only monitor. No cron, paid services or logged-in browser.
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const target = process.argv[2];
if (!["http://127.0.0.1:3100","https://footlink-gray.vercel.app"].includes(target)) {
  throw Error("Explicit FootLink origin required");
}
const watch = process.argv.includes("--watch");
const probe = fileURLToPath(new URL("./check-beta.mjs",import.meta.url));
let misses=0;
do {
  const args = [probe,target];
  if (process.argv.includes("--demo") && target.startsWith("http:")) args.push("--demo");
  const check = spawnSync(process.execPath,args,{stdio:"inherit",timeout:45000});
  if (check.status!==0) {
    misses++;
    console.error(new Date().toISOString(),"경보 · 연속 실패", misses, "회 · 담당자 확인 필요");
    if (!watch) process.exitCode=1;
  } else {
    if (misses>0) console.log(new Date().toISOString(),"응답 복구 · 실제 참가 동작 재확인 필요");
    misses=0;
  }
  if (watch) await sleep(300_000);
} while(watch);
