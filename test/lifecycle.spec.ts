import { expect, test } from "@playwright/test";

import { describeDecision } from "@/components/activity/activity-decision";
import { createDemoSeed } from "@/lib/demo-state/seed";
import {
  acceptParticipation,
  cancelEntireMatch,
  cancelMatch,
  cancelParticipationConfirmation,
  confirmParticipation,
  requestCancellation,
  sweepDemoLifecycle,
  switchProfile,
  withdrawParticipation,
} from "@/lib/demo-state/store";
import { contactWindow, nextLifecycleChange, participationHistory, projectLifecycle } from "@/lib/lifecycle";
import { canViewSharedContact } from "@/lib/shared-contact";

function setup(minutes = 120, slots = 1) {
  const seed = createDemoSeed();
  const game = {
    ...seed.matches[0], start_at: new Date(Date.now() + minutes * 60_000).toISOString(),
    remaining_slots: slots, total_slots: slots,
  };
  const pending = { ...seed.participationRequests[0], single_step: false };
  const host = { ...seed, matches: [game], participationRequests: [pending], currentProfileId: game.creator_profile_id };
  const accepted = acceptParticipation(host, pending.id);
  return { game, ...accepted, player: pending.requester_profile_id, targetId: pending.id };
}

test("legacy approval keeps its deadline and reminder but never discloses contact", () => {
  const { game, state, request, player, targetId } = setup();
  const shared = Date.parse(request.shared_at!);
  const { reminder, deadline } = contactWindow(request, game);
  expect(reminder).toBe(shared + 1_800_000);
  expect(deadline).toBe(shared + 3_600_000);
  expect(contactWindow({ ...request, shared_at: null }, game).deadline).toBe(deadline);
  expect(nextLifecycleChange(state, shared)).toBe(reminder);
  expect(sweepDemoLifecycle(state, reminder - 1)).toBe(state);
  const reminded = sweepDemoLifecycle(state, reminder);
  expect(reminded.notifications[0]).toMatchObject({ kind: "contact_reminder", profile_id: game.creator_profile_id });
  expect(sweepDemoLifecycle(reminded, reminder + 1)).toBe(reminded);
  expect(nextLifecycleChange(reminded, reminder)).toBe(deadline);
  expect(canViewSharedContact(player, request, game, deadline - 1)).toBe(false);
  expect(canViewSharedContact(player, request, game, deadline)).toBe(false);
  expect(describeDecision(state, { kind: "confirm", targetId }, deadline)).toBeNull();
  const expired = sweepDemoLifecycle(reminded, deadline);
  expect(expired.participationRequests[0]).toMatchObject({ status: "expired", accepted_contact_link: null, shared_at: null });
  expect(expired.notifications[0]).toMatchObject({ kind: "request_expired", profile_id: player });
  expect(sweepDemoLifecycle(expired, deadline + 1)).toBe(expired);
  expect(() => confirmParticipation(expired, targetId)).toThrow();
  expect(expired.matches[0].remaining_slots).toBe(1);
});

test("kickoff earlier than the reminder closes the game without an early nudge", () => {
  const { game, state, request, player } = setup(15);
  const start = Date.parse(game.start_at);
  expect(nextLifecycleChange(state, Date.now())).toBe(start);
  expect(contactWindow(request, game).deadline).toBe(start);
  expect(canViewSharedContact(player, request, game, start)).toBe(false);
  const closed = sweepDemoLifecycle(state, start);
  expect(closed.matches[0].status).toBe("closed");
  expect(closed.participationRequests[0]).toMatchObject({ status: "expired", accepted_contact_link: null });
  expect(closed.notifications.some((item) => item.kind === "contact_reminder")).toBe(false);
  expect(participationHistory(switchProfile(closed, player), start)[0].host_note).toContain("경기가 시작");
  expect(participationHistory(closed, start)).toHaveLength(0);
});

test("confirmation lasts until kickoff, and a pending cancellation does not release the seat", () => {
  const { game, state, player, targetId } = setup();
  const confirmed = confirmParticipation(state, targetId);
  const start = Date.parse(game.start_at);
  expect(canViewSharedContact(player, confirmed.request, game, start - 1)).toBe(true);
  expect(canViewSharedContact(player, confirmed.request, game, start)).toBe(false);
  expect(() => requestCancellation(confirmed.state, targetId)).toThrow();
  expect(() => cancelParticipationConfirmation(confirmed.state, targetId)).toThrow();
  const applicant = switchProfile(confirmed.state, player);
  expect(describeDecision(applicant, { kind: "requestCancel", targetId })).toBeTruthy();
  const waiting = requestCancellation(applicant, targetId);
  expect(waiting.state.matches[0].remaining_slots).toBe(0);
  expect(waiting.request.status).toBe("confirmed");
  expect(requestCancellation(waiting.state, targetId).state).toEqual(waiting.state);
  expect(() => cancelParticipationConfirmation(waiting.state, targetId)).toThrow();
  const host = switchProfile(waiting.state, game.creator_profile_id);
  expect(describeDecision(host, { kind: "approveCancel", targetId }, start)).toBeNull();
  expect(() => cancelParticipationConfirmation(projectLifecycle(host, start), targetId)).toThrow();
  const approved = cancelParticipationConfirmation(host, targetId);
  expect(approved.request).toMatchObject({ status: "withdrawn", accepted_contact_link: null, shared_at: null });
  expect(approved.state.matches[0]).toMatchObject({ remaining_slots: 1, status: "open" });
  expect(() => cancelParticipationConfirmation(approved.state, targetId)).toThrow();
});

test("early closure preserves confirmed seats without reopening after cancellation approval", () => {
  const { game, state, player, targetId } = setup(120, 2);
  const confirmed = confirmParticipation(state, targetId);
  const closed = cancelMatch(confirmed.state, game.id);
  expect(closed.match).toMatchObject({ status: "matched", remaining_slots: 1 });
  const waiting = requestCancellation(switchProfile(closed.state, player), targetId);
  const approved = cancelParticipationConfirmation(switchProfile(waiting.state, game.creator_profile_id), targetId);
  expect(approved.state.matches[0]).toMatchObject({ remaining_slots: 2, status: "matched" });
});

test("full cancellation ends every pending, accepted and confirmed application and alerts each player", () => {
  const { game, state, request, player, targetId } = setup(120, 3);
  const confirmed = confirmParticipation(state, targetId);
  const others = state.profiles.filter((p) => ![player, game.creator_profile_id].includes(p.id));
  const host = {
    ...confirmed.state,
    participationRequests: [
      confirmed.request,
      { ...request, id: "accepted", requester_profile_id: others[0].id },
      { ...request, id: "pending", requester_profile_id: others[1].id, status: "pending" as const, accepted_contact_link: null, shared_at: null },
    ],
  };
  expect(() => cancelEntireMatch(switchProfile(host, player), game.id)).toThrow();
  const cancelled = cancelEntireMatch(host, game.id);
  expect(cancelled.match.status).toBe("cancelled");
  for (const row of cancelled.state.participationRequests) {
    expect(row).toMatchObject({ status: "expired", accepted_contact_link: null, shared_at: null });
    expect(cancelled.state.notifications.filter((n) => n.kind === "request_expired" && n.profile_id === row.requester_profile_id)).toHaveLength(1);
  }
  expect(() => cancelEntireMatch(cancelled.state, game.id)).toThrow();
});

test("withdrawal before final confirmation removes the shared contact immediately", () => {
  const { state, player, targetId } = setup();
  const withdrawn = withdrawParticipation(switchProfile(state, player), targetId);
  expect(withdrawn.request).toMatchObject({ status: "withdrawn", accepted_contact_link: null, shared_at: null });
});
