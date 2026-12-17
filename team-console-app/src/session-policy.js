/**
 * Which requests sessionGuard.js checks against storage, and which may use what this copy of the app remembers (up to 30
 * seconds). Every request that isn't a read is checked, so a new route needs nothing here. test/session-guard.test.js
 * walks the routes and fails on one that is neither checked nor listed.
 */

/** Requests that aren't reads and still need no fresh check, each with the reason. Keep it short. */
export const NEEDS_LESS = [
  { method: 'POST', path: /^\/hooks\/github$/, why: "no session: GitHub's signature over the body is checked" },
  { method: 'POST', path: /^\/internal\/awake$/, why: "no session: the app's own request, which carries a proof only it can make" },
  { method: 'POST', path: /^\/oauth\/register$/, why: 'no session: open registration of an agent app, which gives no access by itself' },
  { method: 'POST', path: /^\/oauth\/(token|revoke)$/, why: "no session: the agent's one-time code or token is checked, and a code checks the session it came from" },
  { method: 'POST', path: /^\/auth\/passkey\/(link|signin\/start|signin\/finish)$/, why: 'no session: the link or the passkey is checked' }
];

/** Reads that hand out something that outlives the request: the consent form for an agent's sign-in. */
export const HANDS_OUT = [/^\/oauth\/authorize$/];

const isRead = (method) => ['GET', 'HEAD', 'OPTIONS'].includes(method);

export function needsFresh(method, pathname) {
  if (isRead(method)) return HANDS_OUT.some((re) => re.test(pathname));
  return !NEEDS_LESS.some((r) => r.method === method && r.path.test(pathname));
}
