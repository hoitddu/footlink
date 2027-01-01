import { expect, test } from "@playwright/test";

import { createDemoSeed, normalizeDemoState } from "@/lib/demo-state/seed";
import {
  getHostedMatches, getInboundRequestsForMatch, getMyParticipationRequests,
  getNotificationsForCurrentProfile, getParticipationForMatch,
} from "@/lib/demo-state/selectors";
import {
  acceptParticipation, cancelMatch, cancelParticipationConfirmation, confirmParticipation,
  dismissParticipationRequest, requestCancellation, submitParticipation, sweepDemoLifecycle,
  switchProfile, withdrawParticipation,
} from "@/lib/demo-state/store";
import { participationHistory } from "@/lib/lifecycle";
import { canViewSharedContact } from "@/lib/shared-contact";
import type { DemoAppState } from "@/lib/types";

function setup() {
  const seed = createDemoSeed();
  const game = { ...seed.matches[0], start_at: new Date(Date.now() + 7_200_000).toISOString() };
  const player = seed.currentProfileId;
  const host = game.creator_profile_id;
  const state = { ...seed, participationRequests: [], matches: [game] };
  const apply = (snapshot: DemoAppState) =>
    submitParticipation(snapshot, { matchId: game.id, requestedCount: 1, message: "신청합니다" });
  const submitted = apply(state);
  return { game, player, host, apply, id: submitted.request.id, pending: submitted.state };
}

test("withdrawing clears the host prompt and private dismissal keeps the host's history after reload", () => {
  const { game, host, pending, id, apply } = setup();
  expect(getNotificationsForCurrentProfile(switchProfile(pending, host))[0].kind).toBe("host_request_received");
  expect(() => dismissParticipationRequest(pending, id)).toThrow();
  const withdrawn = withdrawParticipation(pending, id).state;
  expect(withdrawn.notifications).toHaveLength(0);
  expect(() => dismissParticipationRequest(switchProfile(withdrawn, host), id)).toThrow();
  const dismissed = dismissParticipationRequest(withdrawn, id);
  const reloaded = normalizeDemoState(JSON.parse(JSON.stringify(dismissed)));
  expect(participationHistory(withdrawn, Date.now())).toHaveLength(1);
  expect(participationHistory(reloaded, Date.now())).toEqual([]);
  expect(getMyParticipationRequests(reloaded)).toEqual([]);
  expect(getParticipationForMatch(reloaded, game.id)).toBeUndefined();
  const next = apply(reloaded);
  expect(participationHistory(next.state, Date.now())).toEqual([next.request]);
  const inbox = switchProfile(next.state, host);
  expect(getInboundRequestsForMatch(inbox, game.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id, status: "withdrawn" }), next.request,
  ]));
  expect(getNotificationsForCurrentProfile(inbox).map((item) => item.related_request_id)).toEqual([next.request.id]);
});

test("manual closure notifies the waitlist, preserving another player's confirmation", () => {
  const { game, host, player, pending, id, apply } = setup();
  const accepted = acceptParticipation(switchProfile(pending, host), id);
  const confirmed = confirmParticipation(accepted.state, id);
  const other = pending.profiles.find((profile) => ![host, player].includes(profile.id))!.id;
  const waitlisted = apply(switchProfile(confirmed.state, other));
  const closed = cancelMatch(switchProfile(waitlisted.state, host), game.id).state;
  expect(getNotificationsForCurrentProfile(closed)).toHaveLength(0);
  expect(getNotificationsForCurrentProfile(switchProfile(closed, player)).map((item) => item.kind))
    .toEqual(["request_confirmed"]);
  const viewer = switchProfile(closed, other);
  expect(participationHistory(viewer, Date.now())[0].status).toBe("rejected");
  expect(getNotificationsForCurrentProfile(viewer)).toEqual([expect.objectContaining({
    kind: "request_rejected", body: expect.stringContaining(game.title),
    href: `/activity?tab=requests&highlight=${waitlisted.request.id}`,
  })]);
});

test("expiration cannot recreate a dismissed notification on lifecycle sweeps", () => {
  const { game, host, player, pending, id } = setup();
  const { state, request } = acceptParticipation(switchProfile(pending, host), id);
  const shared = Date.parse(request.shared_at!);
  const reminded = sweepDemoLifecycle(state, shared + 1_800_000);
  expect(getNotificationsForCurrentProfile(reminded)[0].body).toContain(game.title);
  expect(getNotificationsForCurrentProfile(switchProfile(reminded, player))[0].kind).toBe("request_accepted");
  const expired = sweepDemoLifecycle(reminded, shared + 3_600_000);
  expect(expired.notifications.map((item) => item.kind)).toEqual(["request_expired"]);
  const hidden = dismissParticipationRequest(switchProfile(expired, player), id);
  const refreshed = sweepDemoLifecycle(normalizeDemoState(hidden), Date.parse(game.start_at));
  expect(refreshed.notifications).toEqual([]);
  expect(participationHistory(refreshed, Date.parse(game.start_at))).toEqual([]);
  expect(getInboundRequestsForMatch(switchProfile(refreshed, host), game.id)[0].status).toBe("expired");
});

test("an unresolved cancellation remains visible at kickoff without contact access or late approval", () => {
  const { game, host, player, pending, id } = setup();
  const accepted = acceptParticipation(switchProfile(pending, host), id);
  const confirmed = confirmParticipation(accepted.state, id);
  const start = Date.parse(game.start_at);
  const applicant = switchProfile(confirmed.state, player);
  expect(participationHistory(applicant, start)).toEqual([]);
  const waiting = requestCancellation(applicant, id).state;
  const after = sweepDemoLifecycle(waiting, start);
  const history = participationHistory(after, start);
  expect(history).toEqual([expect.objectContaining({
    id, status: "confirmed", cancellation_requested_at: expect.any(String), accepted_contact_link: null,
  })]);
  expect(canViewSharedContact(player, history[0], game, start)).toBe(false);
  const organizer = switchProfile(after, host);
  expect(getNotificationsForCurrentProfile(organizer)).toEqual([]);
  expect(() => cancelParticipationConfirmation(organizer, id)).toThrow();
  expect(organizer.matches[0].remaining_slots).toBe(1);
});

test("host games sort by kickoff across UTC seed and Seoul time form values", () => {
  const { game, host, pending } = setup();
  const date = new Date(Date.now() + 172_800_000).toISOString().slice(0, 10);
  const matches = [
    { ...game, id: "late", start_at: date + "T02:42:00Z" },
    { ...game, id: "created", start_at: date + "T10:30:00+09:00" },
    { ...game, id: "early", start_at: date + "T01:07:00Z" },
  ];
  expect(getHostedMatches({ ...pending, currentProfileId: host, matches }).map((row) => row.id))
    .toEqual(["early", "created", "late"]);
});
