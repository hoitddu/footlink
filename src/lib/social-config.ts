import { getAppDataSource, isSupabaseConfigured } from "@/lib/app-config";
import { publicPolicy } from "@/lib/support-email";

const PROVIDERS = ["kakao", "google"] as const;
export type SocialProvider = (typeof PROVIDERS)[number];

// Never derive an OAuth redirect or a sharing URL from Host or forwarded headers.
export function socialOrigin() {
  if (getAppDataSource() !== "supabase" || !isSupabaseConfigured()) return null;
  try {
    const url = new URL(process.env.FOOTLINK_OAUTH_ORIGIN ?? "https://footlink-gray.vercel.app");
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname) &&
      /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    if (url.href !== url.origin + "/" || (url.protocol !== "https:" && !local)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function configuredProviders(): SocialProvider[] {
  const configured = process.env.FOOTLINK_OAUTH_PROVIDERS?.split(",").map(item => item.trim());
  return PROVIDERS.filter(provider => configured?.includes(provider));
}

// An incomplete notice or invalid redirect must not silently enable email login.
export function kakaoOnlyMode() {
  const selected = configuredProviders();
  return selected.length === 1 && selected[0] === "kakao" && process.env.FOOTLINK_EMAIL_LOGIN !== "ready";
}

export function socialProviders(): SocialProvider[] {
  return socialOrigin() && publicPolicy(process.env) ? configuredProviders() : [];
}
