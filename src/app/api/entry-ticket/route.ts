import { getInviteWindowAction } from "@/app/actions/account";
import { NextResponse } from "next/server";

import { isDemoDataSource } from "@/lib/app-config";
import { parseBetaStatus } from "@/lib/current-profile-beta";
import { nextTicket, ticketCounts, type EntryTicket } from "@/lib/entry-ticket";
import { getVisibleFeed } from "@/lib/repositories/matches";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET() {
  if (isDemoDataSource()) return new NextResponse(null, { status: 404, headers });
  try {
    let page = await getVisibleFeed({});
    // Already sorted by kickoff. Continue only when the entire first group is blocked.
    while (!page.matches.length && page.nextCursor) {
      page = await getVisibleFeed({},page.nextCursor);
    }
    const {matches,signedIn} = page;
    let access: EntryTicket["access"] = "guest";
    if (signedIn) {
      const client = await createServerSupabaseClient();
      const { data, error } = await client.rpc("beta_status").abortSignal(AbortSignal.timeout(4000));
      if (error) throw error;
      const status = parseBetaStatus(data);
      access = status.suspended ? "suspended" : status.enrolled ? "member" : "guest";
    }
    // A failed availability lookup must never be interpreted as permission to join.
    const invitesOpen = access === "guest" ? await getInviteWindowAction().catch(() => undefined) : undefined;
    const asOf = Date.now();
    const ticket: EntryTicket = {
      access, invitesOpen, match: nextTicket(matches, asOf), asOf,
      counts: ticketCounts(matches, asOf), hasMore: Boolean(page.nextCursor),
    };
    return NextResponse.json(ticket, { headers });
  } catch {
    // Do not cache a failed request as an empty schedule or forward API errors.
    return NextResponse.json({ error: "TICKET_UNAVAILABLE" }, { status: 503, headers });
  }
}
