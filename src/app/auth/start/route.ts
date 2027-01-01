import { NextResponse, type NextRequest } from "next/server";

import { destination, oauthFlow, privateHeaders, redirectBack, requestOrigin } from "@/lib/social-auth";
import { socialProviders } from "@/lib/social-config";
import { getServerAuthUser } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const origin = requestOrigin(request);
  const site = request.headers.get("sec-fetch-site");
  const length = Number(request.headers.get("content-length"));
  if (!origin || request.headers.get("origin") !== origin || (site && site !== "same-origin") ||
      !/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type") ?? "") ||
      !(length > 0 && length <= 512)) {
    return new NextResponse(null, { status: 403, headers: privateHeaders });
  }
  const form = new URLSearchParams(await request.text());
  const path = destination(form.get("returnTo"));
  const provider = socialProviders().find(item => item === form.get("provider"));
  if (!provider) return redirectBack(origin, path, "failed");
  try {
    if (await getServerAuthUser()) return redirectBack(origin, path, "session");
    const flow = oauthFlow(origin);
    const { data, error } = await flow.client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: origin + "/auth/callback", skipBrowserRedirect: true },
    });
    if (error) return redirectBack(origin, path, "failed");
    const response = NextResponse.redirect(data.url, { status: 303, headers: privateHeaders });
    return flow.begin(response, provider + "|" + path);
  } catch {
    return redirectBack(origin, path, "failed");
  }
}
