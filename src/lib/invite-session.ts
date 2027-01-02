import { validGroupToken } from "@/lib/group-entry";
import { signupReturn } from "@/lib/open-signup";
import { assertDatabaseId } from "@/lib/listing-validation";

// Only the current tab needs these values, including the OAuth round trip.
// The preview page does not spend an invitation or start enrollment.
const groupKey = "fl.group.v1";
const browseKey = "fl.invite.browse.v1";
const pendingKey = "fl.invite.match.v1";
const returnKey = "fl.invite.review.v1";
const lifetime = 15 * 60_000;
export type Invitation = { token: string; until: number; matchId?: string; action?: string };

function remove(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* storage disabled */ }
}

export function forgetInvite() { remove(groupKey); remove(browseKey); }

function validDeadline(until: unknown): until is number {
  return typeof until === "number" && Number.isSafeInteger(until) &&
    until > Date.now() && until <= Date.now() + lifetime;
}

function read(key: string): Invitation | null {
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  const data = JSON.parse(raw);
  if (data?.matchId !== undefined) assertDatabaseId(data.matchId);
  if (data?.action !== undefined && (data.matchId !== undefined || !signupReturn(data.action))) {
    remove(key);
    return null;
  }
  if (!validDeadline(data?.until) || !validGroupToken(data?.token)) {
    remove(key);
    return null;
  }
  return { token:data.token, until:data.until, matchId:data.matchId, action:data.action };
}

function stripFragment() {
  const hash = location.hash.slice(1);
  if (hash) history.replaceState(history.state, "", location.pathname + location.search);
  return hash;
}

// A fragment-less reload may resume only the same game in this tab.
// Never let a malformed or replaced fragment pick up a previous valid token.
export function captureMatchInvite(matchId: string, guest: boolean): Invitation | "invalid" | null {
  if (!location.hash.startsWith("#invite=")) {
    if (!guest) { remove(pendingKey); return null; }
    try {
      const saved = read(pendingKey);
      if (saved?.matchId === matchId) return saved;
    } catch { /* the game remains browsable without storage */ }
    remove(pendingKey);
    return null;
  }
  const token = stripFragment().slice("invite=".length);
  remove(pendingKey);
  remove(returnKey);
  forgetInvite();
  if (!guest) return null;
  if (!validGroupToken(token)) return "invalid";
  const invite = { matchId, token, until:Date.now()+lifetime };
  try { sessionStorage.setItem(pendingKey,JSON.stringify(invite)); } catch { /* handled on click */ }
  return invite;
}

export function clearPendingInvite() { remove(pendingKey); }

export function startMatchInvite(invite: Invitation) {
  if (!validDeadline(invite.until) || !invite.matchId) return false;
  assertDatabaseId(invite.matchId);
  sessionStorage.setItem(groupKey, JSON.stringify(invite));
  remove(pendingKey);
  location.replace("/join");
  return true;
}

// /join#... is a preview. Keep the original deadline while the visitor browses.
// A match-specific invite uses the same pending path as a shared match URL.
export function browseGroupInvite(invite: Invitation, href: string) {
  if (!validDeadline(invite.until)) return false;
  if (href === "/home") {
    sessionStorage.setItem(browseKey, JSON.stringify(invite));
  } else {
    if (!signupReturn(href) || href === "/create") return false;
    sessionStorage.setItem(pendingKey, JSON.stringify({ ...invite, matchId:href.slice(7) }));
  }
  remove(groupKey);
  location.replace(href);
  return true;
}

export function resumeGroupForAction(path: string) {
  if (!signupReturn(path)) return false;
  try {
    const invite = read(browseKey);
    if (!invite || invite.matchId || invite.action) return false;
    sessionStorage.setItem(groupKey, JSON.stringify({ ...invite, action:path }));
    remove(browseKey);
    location.replace("/join");
    return true;
  } catch { return false; }
}

// The original operator /join#token format is still accepted.
export function recoverGroupInvite() {
  const token = stripFragment();
  if (token) {
    forgetInvite();
    remove(pendingKey);
    remove(returnKey);
    if (!validGroupToken(token)) return null;
    sessionStorage.setItem(groupKey,JSON.stringify({token,until:Date.now()+lifetime}));
  }
  return read(groupKey);
}

export function finishGroupInvite(invite: Invitation | null, href: string) {
  forgetInvite();
  // Only a generic invite may return to a user-chosen action.
  const action = href === "/home" ? signupReturn(invite?.action) : null;
  const requestedMatch = action?.startsWith("/match/") ? action.slice(7) : invite?.matchId;
  finishWithReview(action ?? href, requestedMatch);
}

export function finishWithReview(href: string, matchId?: string) {
  if (matchId && href === "/match/"+matchId) {
    // Only an intent to review comes back. Never submit an application automatically.
    try {
      sessionStorage.setItem(returnKey, JSON.stringify({matchId, until:Date.now()+60_000}));
    } catch { /* user can still open the review manually */ }
  }
  location.replace(href);
}

export function takeReviewIntent(matchId: string) {
  try {
    const raw = sessionStorage.getItem(returnKey);
    remove(returnKey);
    const data = raw && JSON.parse(raw);
    return data?.matchId === matchId && validDeadline(data.until);
  } catch { return false; }
}
