// Run only on an approved private worker, never import into the web app.
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { alertCopy } from "../src/lib/alerts.ts";

export function workerConfig(env) {
  if (env.FOOTLINK_MAIL_MODE !== "approved-free") return null;
  const day = Number(env.FOOTLINK_MAX_24H), month = Number(env.FOOTLINK_MAX_31D);
  if (![day,month].every(Number.isSafeInteger) || day<1 || day>50 || month<1 || month>1000 ||
      !env.RESEND_API_KEY || !env.SUPABASE_SERVICE_ROLE_KEY ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.SUPABASE_URL ?? "") ||
      !/^[^\s<>@,;]+@[^\s<>@,;]+$/.test(env.FOOTLINK_FROM ?? "")) throw Error("Invalid private mail settings");
  return {day,month,from:env.FOOTLINK_FROM,key:env.RESEND_API_KEY};
}

export async function dispatchOne(client, config, send=fetch) {
  if (!config) return "disabled";
  const {error,data:job} = await client.rpc("worker_lease_alert",{p_day:config.day,p_month:config.month});
  if (error) throw Error("Queue unavailable");
  if (!job) return "idle";
  if (job.skipped) return "manual";
  let result = "failed";
  if (Object.hasOwn(alertCopy, job.kind) && /^[^\s<>@,;]+@[^\s<>@,;]+$/.test(job.email)) {
    try {
      const response = await send("https://api.resend.com/emails",{
        method:"POST",redirect:"error",signal:AbortSignal.timeout(6000),
        headers:{ Authorization:"Bearer "+config.key,"Content-Type":"application/json","Idempotency-Key":"footlink-"+job.id },
        body:JSON.stringify({ from:config.from,to:[job.email],subject:"[FootLink] 확인할 안내가 있어요",
          text:alertCopy[job.kind]+"\n\n최신 상태와 수신 확인은 FootLink에서 확인해 주세요.\nhttps://footlink-gray.vercel.app/notifications" }),
      });
      if (response.ok && typeof (await response.json()).id==="string") result="sent";
      else if ([408,429].includes(response.status) || response.status>=500) result="retry";
    } catch { result="retry"; }
  }
  // Match the database retry limit when reporting the final attempt.
  if (result === "retry" && job.can_retry === false) result = "failed";
  const done = await client.rpc("worker_finish_alert",{p_id:job.id,p_lease:job.lease,p_result:result});
  if (done.error) throw Error("Delivery status unavailable");
  return done.data ? result : "superseded";
}

async function main() {
  const config = workerConfig(process.env);
  if (!config) { console.log("Mail disabled. Use manual acknowledgement."); return; }
  const client = createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
    {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  do {
    let result;
    try { result = await dispatchOne(client,config); }
    catch { result="unavailable"; }
    if (result!=="idle") console.log(new Date().toISOString(),result);
    if (!process.argv.includes("--watch")) {
      if (["failed","unavailable"].includes(result)) process.exitCode=1;
      break;
    }
    await sleep(["idle","unavailable"].includes(result) ? 15000 : 1100);
  } while (true);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(()=> { console.error("Mail worker disabled. Verify private settings."); process.exitCode=1; });
}
