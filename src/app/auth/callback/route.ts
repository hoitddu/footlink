import { NextResponse, type NextRequest } from "next/server";

import { destination, oauthFlow, privateHeaders, redirectBack, requestOrigin } from "@/lib/social-auth";
import { socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const origin = requestOrigin(request);
  if (!origin) return new NextResponse(null, { status: 403, headers: privateHeaders });
  const flow = oauthFlow(origin, request);
  const [provider, next] = (flow.state ?? "").split("|");
  const path = destination(next);
  const finish = (reason?: Parameters<typeof redirectBack>[2]) => flow.finish(redirectBack(origin, path, reason));
  const params = request.nextUrl.searchParams;
  if (!socialProviders().some(enabled => enabled === provider)) return finish("failed");
  if (params.get("error") === "access_denied") return finish("cancelled");
  const codes = params.getAll("code");
  if (params.has("error") || codes.length !== 1 || !/^[a-zA-Z0-9_-]{8,512}$/.test(codes[0])) return finish("failed");
  try {
    // Even an anonymous session created in another tab must survive this round trip.
    if (await getServerAuthUser()) return finish("session");
    const { data, error } = await flow.client.auth.exchangeCodeForSession(codes[0]);
    // Never replay a single-use code or enqueue a background sign-in.
    if (error?.status === 429) return finish("busy");
    if (error || data.user.is_anonymous || !data.user.identities?.some(identity => identity.provider === provider)) {
      return finish("failed");
    }
    if (!data.user.email || !data.user.email_confirmed_at) return finish("email");
    const { access_token, refresh_token } = data.session;
    const app = await createServerSupabaseClient();
    const result = await app.auth.setSession({ access_token, refresh_token });
    return result.error || result.data.user?.id !== data.user.id ? finish("failed") : finish();
  } catch {
    return finish("failed");
  }
}
