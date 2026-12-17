/**
 * Which requests sessionGuard.js checks against storage, and which may use what this copy of the app remembers (up to 30
 * seconds). Every request that isn't a read is checked, so a new route needs nothing here. test/session-guard.test.js
 * walks the routes and fails on one that is neither checked nor listed.
 */

// Exactly the route: a share or preview token (share.js) and a collection name (data/rules.js), nothing else.
const DATA_QUERY = /^(?:\/s\/evs_[A-Za-z0-9_.-]{20,700})?\/_data\/[a-z][a-z0-9-]{0,39}\/_query\/?$/;

/** Requests that aren't reads and still need no fresh check, each with the reason. Keep it short. */
export const NEEDS_LESS = [
  { method: 'POST', path: /^\/api\/hooks\/github$/, why: "no session: GitHub's signature over the body is checked" },
  { method: 'POST', path: /^\/auth\/password-email$/, why: "no session: the owner is signed out, and the email goes only to the owner's own address" },
  { method: 'POST', path: /^\/auth\/set-password$/, why: "no session: the one-time context from App ID's email is checked" },
  { method: 'POST', path: /^\/api\/auth\/passkey\/(link|signin\/start|signin\/finish)$/, why: 'no session: the link or the passkey is checked' },
  { method: 'POST', path: /^\/_auth\/logout$/, why: "only clears this browser's cookie for the tools" },
  { method: 'POST', path: DATA_QUERY, why: 'reads saved data; POST only because the filters are in the body' }
];

/** Reads that hand out something that outlives the request: a ticket for the tools, or a preview link. */
export const HANDS_OUT = [
  /^\/auth\/login$/,
  /^\/site(\/|$)/,
  /^\/api\/(site|share|share\/preview|agent-guide)$/
];

const isRead = (method) => ['GET', 'HEAD', 'OPTIONS'].includes(method);

export function needsFresh(method, pathname) {
  if (isRead(method)) return HANDS_OUT.some((re) => re.test(pathname));
  return !NEEDS_LESS.some((r) => r.method === method && r.path.test(pathname));
}
