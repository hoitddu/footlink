import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

// Reads may overlap. The database also checks the deadline on every mutation.
let lastSweep = 0;
let pending: Promise<void> | undefined;

export async function ensureMatchLifecycleMaintenance() {
  if (pending) return pending;
  if (!(await getServerAuthUser())) return;
  if (pending) return pending;
  const client = await createServerSupabaseClient();
  if (pending) return pending;
  pending = (async () => {
    const { error } = await client.rpc("close_expired_matches");
    if (error) throw new Error("LIFECYCLE_UNAVAILABLE");
    lastSweep = Date.now();
  })().finally(() => { pending = undefined; });
  return pending;
}

export function scheduleMatchLifecycleMaintenance() {
  if (Date.now() - lastSweep < 15_000) return;
  void ensureMatchLifecycleMaintenance().catch(() => {
    console.error("FootLink lifecycle maintenance failed");
  });
}
