import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { isSignupPath } from "@/lib/open-signup";
import { accountReturn } from "@/lib/account-return";
import { socialOrigin } from "@/lib/social-config";
import { getSupabasePublishableKey, getSupabaseUrl } from "@/lib/supabase/config";

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export function requestOrigin(request: NextRequest) {
  const origin = socialOrigin();
  return origin && request.nextUrl.protocol + "//" + request.headers.get("host") === origin ? origin : null;
}

export function destination(value: unknown) {
  return value === "/join" || isSignupPath(value) ? value : accountReturn(value);
}

export function redirectBack(origin: string, path: string, failure?: "cancelled" | "failed" | "session" | "email" | "busy") {
  const entry = path === "/join" || isSignupPath(path);
  const target = new URL(failure && !entry ? "/account" : path, origin);
  if (failure) {
    target.searchParams.set("social", failure);
    if (!entry && path !== "/account") target.searchParams.set("returnTo", path);
  }
  // Drop inherited provider fragments as well as the code and any error text.
  return NextResponse.redirect(target.href + "#", { status: 303, headers: privateHeaders });
}

// The SDK stores its proof verifier in a dedicated, short-lived HttpOnly cookie.
// Never persist the OAuth provider's tokens in the browser's Supabase session.
export function oauthFlow(origin: string, request?: NextRequest) {
  const secure = origin.startsWith("https:");
  const name = (secure ? "__Host-" : "") + "fl-social";
  const options = { secure, sameSite: "lax" as const, httpOnly: true, path: "/", maxAge: 600 };
  const verifier = name + "-code-verifier";
  const state = name + "-return";
  let value = "";
  const client = createServerClient(getSupabaseUrl(), getSupabasePublishableKey(), {
    cookieOptions: { name },
    cookies: {
      getAll: () => request?.cookies.getAll(verifier) ?? [],
      setAll: cookies => {
        if (!request) value = cookies.find(cookie => cookie.name === verifier)?.value ?? value;
      },
    },
  });
  return {
    client,
    state: request?.cookies.get(state)?.value,
    begin(response: NextResponse, next: string) {
      if (!value) throw new Error("PKCE_UNAVAILABLE");
      response.cookies.set(verifier, value, options);
      response.cookies.set(state, next, options);
      return response;
    },
    finish(response: NextResponse) {
      response.cookies.set(verifier, "", { ...options, maxAge: 0, expires: new Date(0) });
      response.cookies.set(state, "", { ...options, maxAge: 0, expires: new Date(0) });
      return response;
    },
  };
}
