import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";

import { getSupabasePublishableKey, getSupabaseUrl } from "@/lib/supabase/config";

export async function createServerSupabaseClient() {
  const cookieStore = await cookies();

  return createServerClient(getSupabaseUrl(), getSupabasePublishableKey(), {
    db: { retry: false }, // Surface transient failures once and let the user retry.
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Components may read cookies in a read-only context.
        }
      },
    },
  });
}

export function createPublicServerSupabaseClient() {
  return createServerClient(getSupabaseUrl(), getSupabasePublishableKey(), {
    db: { retry: false }, // Surface transient failures once and let the user retry.
    cookies: {
      getAll() {
        return [];
      },
      setAll() {
        // Public reads do not need cookie persistence.
      },
    },
  });
}

export const getServerAuthUser = cache(async () => {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error && error.name !== "AuthSessionMissingError" && !error.message.toLowerCase().includes("auth session missing")) {
    throw error;
  }
  return user;
});
