import { NextResponse } from "next/server";
import { getAppDataSource } from "@/lib/app-config";
import { getServerAuthUser, createServerSupabaseClient } from "@/lib/supabase/server";
import { parsePushDevice } from "@/lib/push-device";
import { socialOrigin } from "@/lib/social-config";

export const dynamic = "force-dynamic";
const reply = (value: object, status = 200) => NextResponse.json(value, {
  status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
});
const fail = (status = 503) => reply({ ok: false, error: status === 429 ? "LIMIT" : "UNAVAILABLE" }, status);

async function run(action: string, device?: ReturnType<typeof parsePushDevice>) {
  if (getAppDataSource() !== "supabase") return fail();
  try {
    const account = await getServerAuthUser();
    if (!account || account.is_anonymous || !account.email_confirmed_at) return fail(401);
    const client = await createServerSupabaseClient();
    const { data, error } = await client.rpc("push_settings", {
      p_action: action, p_endpoint: device?.endpoint ?? null, p_key: device?.keys.p256dh ?? null,
      p_auth: device?.keys.auth ?? null,
    }).abortSignal(AbortSignal.timeout(5000));
    if (error) {
      if (error.message === "LOGIN_REQUIRED") return fail(403);
      if (["RATE_LIMIT_HOUR", "DEVICE_LIMIT"].includes(error.message)) return fail(429);
      return fail();
    }
    if (action === "key") return typeof data?.publicKey === "string" && /^B[\w-]{86}$/.test(data.publicKey)
      ? reply({ publicKey: data.publicKey }) : fail();
    return typeof data?.subscribed === "boolean" ? reply({ ok: true, subscribed: data.subscribed }) : fail();
  } catch { return fail(); }
}

export function GET() { return run("key"); }

export async function POST(request: Request) {
  const origin = socialOrigin();
  if (!origin || request.headers.get("origin") !== origin ||
      !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return fail(403);
  if (Number(request.headers.get("content-length")) > 4096) return fail(413);
  try {
    const text = await request.text();
    if (text.length > 4096) return fail(413);
    const { action, subscription } = JSON.parse(text);
    const device = parsePushDevice(subscription);
    if (!device || !["subscribe", "unsubscribe", "status", "test"].includes(action)) return fail(400);
    return run(action, device);
  } catch { return fail(400); }
}
