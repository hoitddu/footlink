import { NextResponse } from "next/server";

import { isDemoDataSource } from "@/lib/app-config";
import { parseBetaStatus } from "@/lib/current-profile-beta";
import { nextTicket, type EntryTicket } from "@/lib/entry-ticket";
import { getVisibleFeed } from "@/lib/repositories/matches";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET() {
  if (isDemoDataSource()) return new NextResponse(null, { status: 404, headers });
  try {
    const { matches, signedIn } = await getVisibleFeed({ regionSlug: "suwon" });
    let access: EntryTicket["access"] = "guest";
    if (signedIn) {
      const client = await createServerSupabaseClient();
      const { data, error } = await client.rpc("beta_status").abortSignal(AbortSignal.timeout(4000));
      if (error) throw error;
      const status = parseBetaStatus(data);
      access = status.suspended ? "suspended" : status.enrolled ? "member" : "guest";
    }
    const asOf = Date.now();
    const ticket: EntryTicket = { access, match: nextTicket(matches, asOf), asOf };
    return NextResponse.json(ticket, { headers });
  } catch {
    // Do not cache a failed request as an empty schedule or forward API errors.
    return NextResponse.json({ error: "TICKET_UNAVAILABLE" }, { status: 503, headers });
  }
}
