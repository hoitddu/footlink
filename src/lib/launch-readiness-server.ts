import "server-only";
import { cache } from "react";
import { freeLimitsOk, parseReadiness } from "@/lib/launch-checks";
import { socialOrigin, socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { publicPolicy } from "@/lib/support-email";

// Deduplicate the counter read only within this render. Never persist across requests.
export const venueBudget = cache(async () => {
  try {
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_venue_budget")
      .abortSignal(AbortSignal.timeout(3500));
    return error ? null : data;
  } catch { return null; }
});

export async function loadLaunchReadiness() {
  try {
    const client = await createServerSupabaseClient();
    const [{ data, error }, budget] = await Promise.all([
      client.rpc("launch_readiness").abortSignal(AbortSignal.timeout(5000)), venueBudget(),
    ]);
    if (error) return null;
    const origin = socialOrigin();
    return parseReadiness(data, {
      policy: !!publicPolicy(process.env),
      kakao: !!origin && socialProviders().includes("kakao") &&
        (process.env.VERCEL_ENV !== "production" || origin === "https://footlink-gray.vercel.app"),
      budget: freeLimitsOk(budget, process.env),
    });
  } catch { return null; }
}
