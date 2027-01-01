import type { SupabaseClient } from "@supabase/supabase-js";
import { buildContactActions, type ContactActionKind } from "@/lib/contact";
import { canViewSharedContact } from "@/lib/shared-contact";
import type { Match, ParticipationRequest } from "@/lib/types";

// Never infer contact details from a match or profile. Authorization and expiry
// are re-evaluated by the database for every release.
export async function withReleasedContacts(client: SupabaseClient, rows: ParticipationRequest[]) {
  const ids = rows.filter((row) => row.status === "confirmed").map((row) => row.id);
  const released = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await client.rpc("beta_contact_status", { p_ids: ids.slice(i, i + 100) });
    if (error) throw error;
    for (const [id, allowed] of Object.entries(data ?? {})) {
      if (allowed === true) released.add(id);
    }
  }
  return rows.map((row) => ({ ...row, accepted_contact_link: null, contact_released: row.status === "confirmed" && released.has(row.id) }));
}

// This is the only live path that obtains the actual destination. A blocked,
// cancelled, expired or ineligible request must never fall back to a cached URL.
export async function getReleasedHref(
  client: SupabaseClient,
  viewer: string | undefined,
  request: ParticipationRequest,
  match: Match,
  kind: ContactActionKind,
  signal: AbortSignal,
) {
  const allowed = () => !signal.aborted && request.contact_released === true &&
    canViewSharedContact(viewer, request, match, Date.now());
  if (!allowed()) return null;
  const { data, error } = await client.rpc("beta_contacts", { p_ids: [request.id] }).abortSignal(signal);
  if (error) throw error;
  const value: unknown = data?.[request.id];
  if (!allowed() || typeof value !== "string") return null;
  return buildContactActions(request.entry_channel, value).find((action) => action.kind === kind)?.href ?? null;
}
