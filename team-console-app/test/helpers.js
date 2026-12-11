import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createTeamConsoleServer } from '../src/server.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';

/** A fetch that never leaves the machine: every request fails like an unreachable API. */
export const offlineFetch = async () => new Response('offline', { status: 503 });

export const TEST_SESSION_SECRET = 'team-console-test-secret-0123456789'; // pragma: allowlist secret

export async function makeTempDir(prefix = 'tc-test-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** Fake IAM membership: admin@corp.example is an Admin, user@corp.example a User, anyone else is outside the team. */
export function fakeIamService(extra = {}) {
  return {
    invitesEnabled: true,
    listTeam: async () => ({ usersGroupId: 'ug', adminsGroupId: 'ag', members: [] }),
    listAccountUsers: async () => [],
    resolveMembership: async (email) => {
      if (email === 'admin@corp.example') return 'admin';
      if (email === 'user@corp.example') return 'user';
      return 'none';
    },
    resolveRole: async (email) => (email === 'admin@corp.example' ? 'admin' : 'user'),
    ...extra
  };
}

/**
 * Start a Team Console on a random port. Defaults to a production-like (non-demo) config with
 * access groups set, no IAM credentials and no live status fetches.
 */
export async function startServer(envOverrides = {}, overrides = {}) {
  const dir = await makeTempDir('tc-srv-');
  const env = {
    STORAGE_MODE: 'local',
    DATA_DIR: dir,
    PORT: '0',
    DISABLE_LIVE_STATUS_FETCH: 'true',
    ...envOverrides
  };
  const cfg = loadConfig(env);
  const { server, auth, store, config } = createTeamConsoleServer(cfg, {
    env: envOverrides,
    catalogService: createCatalogService(cfg, { fetchImpl: offlineFetch }),
    ...overrides
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    dir,
    config,
    auth,
    store,
    baseUrl: `http://127.0.0.1:${port}`,
    cookieFor(email, role = 'user') {
      return auth
        .buildSessionCookieHeader({ email, name: email.split('@')[0], initials: 'TC', role, method: 'appid-oidc', ep: 0 }, false)
        .split(';')[0];
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(dir, { recursive: true, force: true });
    }
  };
}

/** Env for a signed-in, non-demo deployment with Users and Admins access groups. */
export const PROD_ENV = {
  DEMO_MODE: 'false',
  SESSION_SECRET: TEST_SESSION_SECRET,
  USERS_ACCESS_GROUP_ID: 'AccessGroupId-users',
  ADMINS_ACCESS_GROUP_ID: 'AccessGroupId-admins'
};

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
