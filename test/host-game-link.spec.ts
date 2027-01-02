import { expect, test } from "@playwright/test";
import { readHostLink, validHostLimit, type HostLinkAction } from "../src/lib/host-game-link";

const matchId = "10000000-0000-4000-8000-000000000001";
const revision = "20000000-0000-4000-8000-000000000002";
const nextRevision = "20000000-0000-4000-8000-000000000003";
const now = Date.parse("2027-01-01T00:00:00Z");
const origin = "https://footlink.example.invalid";
const token = "a1".repeat(32);
const issued = {
  status: "created", matchId, revision, token, capacity: 5, available: 8, joined: 0,
  expiresAt: "2027-01-04T00:00:00Z", internal: "server only",
};
const read = (action: HostLinkAction, changes: Record<string, unknown> = {}) =>
  readHostLink({ ...issued, ...changes }, action, matchId, 5, origin, now, action === "rotate" ? revision : null);

test("only successful issue returns a secret, in the match fragment only", () => {
  const result = read("create");
  expect(result).toEqual({
    status: "created", url: origin + "/match/" + matchId + "#invite=" + token,
    capacity: 5, joined: 0, unreserved: 3, expiresAt: "2027-01-04T00:00:00.000Z", revision,
  });
  expect(read("status", { status: "active", joined: 2, available: 3 })).toEqual({
    status: "active", capacity: 5, joined: 2, unreserved: 0, expiresAt: "2027-01-04T00:00:00.000Z", revision,
  });
  expect(read("status", { status: "inactive" })).toEqual({ status: "inactive", unreserved: 8 });
  expect(read("revoke", { status: "revoked" })).toEqual({ status: "revoked" });
});

test("a stale tab cannot mistake an old revision, denial or status reply for a new link", () => {
  expect(read("rotate", { revision: nextRevision }).status).toBe("created");
  for (const result of [
    read("rotate"), read("rotate", { status: "inactive", available: 0 }), read("status"),
    read("create", { status: "active" }), read("create", { status: "exists" }),
    read("rotate", { status: "exists" }), read("revoke"),
  ]) {
    expect(result.status).toBe("error");
    expect(JSON.stringify(result)).not.toContain(token);
  }
  expect(read("status", { status: "unverified" })).toMatchObject({ message: "운영자의 대관 확인이 필요해요. 확인이 끝나면 초대할 수 있어요." });
  expect(read("create", { status: "full", available: 3 })).toMatchObject({ message: expect.stringContaining("최대 3명") });
});

test("invalid invitation counts, identity, lifetime and bearer data fail closed", () => {
  for (const value of [0, -1, 11, 1.5, "5", NaN, null]) expect(validHostLimit(value)).toBe(false);
  for (const value of [1, 5, 10]) expect(validHostLimit(value)).toBe(true);
  for (const changes of [
    { available: 4 }, { available: 101 }, { available: "8" }, { capacity: 6 }, { joined: 1 },
    { revision: undefined }, { matchId: revision }, { token: token + "?via=share" },
    { expiresAt: new Date(now).toISOString() }, { expiresAt: "2027-01-04T01:00:00Z" },
  ]) {
    const result = read("create", changes);
    expect(result.status).toBe("error");
    expect(JSON.stringify(result)).not.toContain(token);
  }
});
