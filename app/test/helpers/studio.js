// A running studio and a browser for it, for tests.
import { createAuthenticator } from './authenticator.js';

export const STUDIO = 'https://studio.example.com';

export async function listen(app) {
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return {
    ...app,
    baseUrl: `http://127.0.0.1:${app.server.address().port}`,
    close: () => new Promise((resolve) => {
      app.server.closeAllConnections?.();
      app.server.close(resolve);
    })
  };
}

/** A browser: keeps cookies, sends the studio's Origin, and holds passkeys. */
export function browser(srv, origin = STUDIO) {
  const jar = new Map();
  const b = {
    jar,
    srv,
    origin,
    async fetch(pathname, { method = 'GET', body, headers = {} } = {}) {
      const res = await fetch(`${b.srv.baseUrl}${pathname}`, {
        method,
        redirect: 'manual',
        headers: {
          ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
          ...(method === 'GET' ? {} : { Origin: origin }),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      for (const c of res.headers.getSetCookie()) {
        const [, k, v] = c.match(/^([^=]+)=([^;]*)/);
        if (v && !/Max-Age=0/.test(c)) jar.set(k, v);
        else jar.delete(k);
      }
      return res;
    },
    async post(action, body = {}) {
      const res = await b.fetch(`/api/auth/passkey/${action}`, { method: 'POST', body });
      return { status: res.status, res, ...(await res.json()) };
    },
    async create(proof = {}, { device = createAuthenticator(), tweak = {}, name } = {}) {
      const start = await b.post('register/start', proof);
      if (start.status !== 200) return { ...start, device };
      const credential = device.create(start.options, STUDIO, tweak);
      return { device, start, credential, ...(await b.post('register/finish', { ...proof, credential, name })) };
    },
    async signIn(device, { site, tweak = {} } = {}) {
      const start = await b.post('signin/start', site ? { site } : {});
      if (start.status !== 200) return start;
      const credential = device.get(start.options, STUDIO, tweak);
      return { start, credential, ...(await b.post('signin/finish', { credential })) };
    },
    signedIn: async () => (await (await b.fetch('/api/auth/status')).json()).authenticated
  };
  return b;
}
