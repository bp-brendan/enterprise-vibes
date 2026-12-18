// A Workplane that signs people in with passkeys, and browsers for it, for tests.
import { createAuthenticator } from '../../app/test/helpers/authenticator.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';

export { heldOpen } from '../../app/test/helpers/held.js';
export { createAuthenticator };
export const HOME = 'https://workplane.example.com';
export const ADMIN = 'admin@corp.example';
export const MEMBER = 'user@corp.example';
export const LAUNCH = 'launch-token-for-tests';

/** IBM Cloud access groups a test can change: email → 'admin' | 'user'. `down`: what asking IAM throws. */
export function accessGroups(roles = { [ADMIN]: 'admin', [MEMBER]: 'user' }) {
  const groups = { roles: new Map(Object.entries(roles)), down: null, unsure: false, names: [] };
  groups.iam = fakeIamService({
    resolveMembership: async (email) => {
      if (groups.down) throw groups.down;
      return groups.roles.get(email) || 'none';
    },
    // Certain only while `unsure` is off: half an answer from IBM Cloud must not count as having left.
    isNotInTeam: async (email) => {
      if (groups.down) throw groups.down;
      return !groups.unsure && !groups.roles.has(email);
    },
    isNotAdmin: async (email) => {
      if (groups.down) throw groups.down;
      return !groups.unsure && groups.roles.get(email) !== 'admin';
    },
    listAccountUsers: async () => groups.names,
    listTeam: async () => ({ usersGroupId: 'ug', adminsGroupId: 'ag', members: [...groups.roles].map(([email, role]) => ({ iamId: `IBMid-${email}`, email, name: email, role })) }),
    setMemberRole: async (id, role) => {
      groups.roles.set(id.replace('IBMid-', ''), role);
      return { iamId: id, role };
    },
    removeMember: async (id) => {
      groups.roles.delete(id.replace('IBMid-', ''));
      return { ok: true, iamId: id };
    }
  });
  return groups;
}

/** Starts one; `t` keeps its log (`lines`) out of the test output. `again(env)`: another copy on the same storage. */
export async function workplane(fn, { t, env = {}, groups = accessGroups(), overrides = {} } = {}) {
  const clock = { at: Date.now() };
  const lines = [];
  if (t) for (const level of ['log', 'error', 'warn']) t.mock.method(console, level, (...args) => lines.push(args.join(' ')));
  const open = [];
  const start = async (more = {}) => {
    const srv = await startServer({
      ...PROD_ENV, SIGNIN_METHOD: 'passkey', PUBLIC_BASE_URL: HOME, ADMIN_EMAILS: ADMIN, BOOTSTRAP_TOKEN: LAUNCH, BOOTSTRAP_TOKEN_ISSUED_AT: new Date(clock.at).toISOString(), ...env, ...more
    }, { iamService: groups.iam, mcpLog: null, now: () => clock.at, oauthLimiter: { take: () => true }, signInLimiter: { take: () => ({ ok: true }) }, ...overrides });
    open.push(srv);
    return srv;
  };
  const srv = await start();
  try {
    return await fn({ srv, groups, clock, lines, again: (more = {}) => start({ DATA_DIR: srv.dir, ...more }) });
  } finally {
    for (const s of open.reverse()) await s.close();
  }
}

/** A browser: keeps cookies, sends Workplane's Origin, and creates and uses passkeys. */
export function browser(srv, origin = HOME) {
  const jar = new Map();
  const b = {
    jar,
    srv,
    origin,
    async fetch(path, { method = 'GET', body, form, headers = {} } = {}) {
      const res = await fetch(`${b.srv.baseUrl}${path}`, {
        method,
        redirect: 'manual',
        headers: {
          ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
          ...(method === 'GET' ? {} : { Origin: origin }),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers
        },
        ...(form ? { body: new URLSearchParams(form) } : body === undefined ? {} : { body: JSON.stringify(body) })
      });
      for (const c of res.headers.getSetCookie()) {
        const [, k, v] = c.match(/^([^=]+)=([^;]*)/);
        if (v && !/Max-Age=0/.test(c)) jar.set(k, v);
        else jar.delete(k);
      }
      return res;
    },
    async json(path, options) {
      const res = await b.fetch(path, options);
      return { status: res.status, res, ...(await res.json()) };
    },
    post: (action, body = {}) => b.json(`/auth/passkey/${action}`, { method: 'POST', body }),
    async create(proof = {}, { device = createAuthenticator(), tweak = {}, name } = {}) {
      const start = await b.post('register/start', proof);
      if (start.status !== 200) return { ...start, device };
      const credential = device.create(start.options, HOME, tweak);
      return { device, start, credential, ...(await b.post('register/finish', { ...proof, credential, name })) };
    },
    async signIn(device, { ask = {}, tweak = {} } = {}) {
      const start = await b.post('signin/start', ask);
      if (start.status !== 200) return start;
      const credential = device.get(start.options, HOME, tweak);
      return { start, credential, ...(await b.post('signin/finish', { credential })) };
    },
    me: async () => {
      const me = await b.json('/api/me');
      return me.status === 200 ? `${me.user.role} ${me.user.email}` : me.status;
    }
  };
  return b;
}

/** An Admin who just used the launch link, and someone who used the invite link that Admin made. */
export async function firstAdmin(srv) {
  const admin = browser(srv);
  const { device, status, signedIn } = await admin.create({ launch: LAUNCH, email: ADMIN });
  if (status !== 200 || !signedIn) throw new Error(`launch link: ${status}`);
  return Object.assign(admin, { device });
}
export async function invited(admin, email, srv = admin.srv) {
  const link = await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email } });
  if (link.status !== 201) throw new Error(`invite link: ${link.status} ${link.error}`);
  const who = browser(srv);
  const made = await who.create({ invite: link.url.split('#invite=')[1] });
  return Object.assign(who, { device: made.device, made });
}
