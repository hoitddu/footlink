import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createDemoSeed } from "@/lib/demo-state/seed";
import { projectLifecycle } from "@/lib/lifecycle";
import { getReleasedHref, withReleasedContacts } from "@/lib/supabase/released";
import type { ParticipationRequest } from "@/lib/types";

function fixture() {
  const seed = createDemoSeed();
  const match = seed.matches[0];
  const request: ParticipationRequest = {
    ...seed.participationRequests[0],
    status: "confirmed",
    shared_at: new Date().toISOString(),
    accepted_contact_link: "01099999999", // A stale value must never be used.
    contact_released: true,
  };
  return { match, request, viewer: request.requester_profile_id };
}

function clientWithResult(data: unknown, duringRead?: () => void) {
  const calls: { name: string; ids: string[] }[] = [];
  const client = {
    rpc(name: string, params: { p_ids: string[] }) {
      calls.push({ name, ids: params.p_ids });
      const response = { data, error: null };
      if (name === "beta_contact_status") return Promise.resolve(response);
      return { abortSignal: async () => {
        duringRead?.();
        return response;
      } };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test("prefetch obtains flags only and cannot serialize a previously released value", async () => {
  const { request } = fixture();
  const { client, calls } = clientWithResult({ [request.id]: true });
  const rows = await withReleasedContacts(client, [request, { ...request, id: "inactive", status: "withdrawn" }]);
  expect(calls).toEqual([{ name: "beta_contact_status", ids: [request.id] }]);
  expect(rows).toMatchObject([
    { contact_released: true, accepted_contact_link: null },
    { contact_released: false, accepted_contact_link: null },
  ]);
  const malformed = clientWithResult({ [request.id]: request.accepted_contact_link });
  expect((await withReleasedContacts(malformed.client, [request]))[0].contact_released).toBe(false);
});

test("each contact click uses the fresh release for the same request and requested channel only", async () => {
  const { match, viewer, request } = fixture();
  const { signal } = new AbortController();
  const { client, calls } = clientWithResult({ [request.id]: "01012345678" });
  expect(await getReleasedHref(client, viewer, request, match, "sms", signal)).toBe("sms:01012345678");
  expect(await getReleasedHref(client, viewer, request, match, "call", signal)).toBe("tel:01012345678");
  expect(await getReleasedHref(client, viewer, request, match, "openchat", signal)).toBeNull();
  expect(calls).toEqual(Array(3).fill({ name: "beta_contacts", ids: [request.id] }));
  for (const result of [{}, { other: "01012345678" }, { [request.id]: "https://other.example" }, null]) {
    expect(await getReleasedHref(clientWithResult(result).client, viewer, request, match, "call", signal)).toBeNull();
  }
  const chat = "https://open.kakao.com/o/valid";
  expect(await getReleasedHref(clientWithResult({ [request.id]: chat }).client, viewer,
    { ...request, entry_channel: "openchat" }, match, "openchat", signal)).toBe(chat);
});

test("blocked, expired, stale identity and cancelled requests never fall back to the old destination", async () => {
  const { match, request, viewer } = fixture();
  const { signal } = new AbortController();
  const { client, calls } = clientWithResult({ [request.id]: "01012345678" });
  for (const changed of [
    { status: "withdrawn" as const }, { contact_released: false },
    { status: "accepted" as const }, { status: "pending" as const },
  ]) {
    expect(await getReleasedHref(client, viewer, { ...request, ...changed }, match, "call", signal)).toBeNull();
  }
  expect(await getReleasedHref(client, match.creator_profile_id, request, match, "call", signal)).toBeNull();
  expect(await getReleasedHref(client, viewer, request, { ...match, status: "cancelled" }, "call", signal)).toBeNull();
  expect(await getReleasedHref(client, viewer, request, { ...match, on_hold: true }, "call", signal)).toBeNull();
  expect(calls).toEqual([]);
  const rows = projectLifecycle({ ...createDemoSeed(), matches: [match], participationRequests: [request] },
    Date.parse(match.start_at)).participationRequests;
  expect(rows[0]).toMatchObject({ contact_released: false, accepted_contact_link: null });
});

test("navigation stops when a deadline passes or the page loses focus during a read", async () => {
  const { match, request, viewer } = fixture();
  const data = { [request.id]: "01012345678" };
  const controller = new AbortController();
  const aborted = clientWithResult(data, () => controller.abort());
  expect(await getReleasedHref(aborted.client, viewer, request, match, "call", controller.signal)).toBeNull();
  const expired = clientWithResult(data, () => { match.start_at = new Date(0).toISOString(); });
  expect(await getReleasedHref(expired.client, viewer, request, match, "call", new AbortController().signal)).toBeNull();
});
