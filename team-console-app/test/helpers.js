import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createFakeGithub } from '../src/repo/fakeGithub.js';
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
 * Start a Workplane on a random port. Defaults to a production-like (non-demo) config with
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
  const { server, auth, store, config, repoSync, mcp, catalogImporter, fleetPolicyReady, deployKeyReady } = createTeamConsoleServer(cfg, {
    env: envOverrides,
    catalogService: createCatalogService(cfg, { fetchImpl: offlineFetch }),
    // Team catalog import jobs stay off unless a test turns them on (they write to the store in the background).
    skipCatalogImporter: true,
    ...overrides
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    dir,
    config,
    auth,
    store,
    repoSync,
    mcp,
    catalogImporter,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    cookieFor(email, role = 'user') {
      return auth
        .buildSessionCookieHeader({ email, name: email.split('@')[0], initials: 'TC', role, method: 'appid-oidc', ep: 0 }, false)
        .split(';')[0];
    },
    fleetPolicyReady,
    deployKeyReady,
    async close() {
      await fleetPolicyReady?.catch(() => {});
      await deployKeyReady?.catch(() => {});
      repoSync?.cancelBackgroundSync?.();
      await repoSync?.whenIdle?.().catch(() => {});
      catalogImporter?.stop();
      await catalogImporter?.idle().catch(() => {});
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  };
}

/** Env for a signed-in, non-demo deployment with Users and Admins access groups. */
export const PROD_ENV = {
  DEMO_MODE: 'false',
  SESSION_SECRET: TEST_SESSION_SECRET,
  USERS_ACCESS_GROUP_ID: 'AccessGroupId-users',
  ADMINS_ACCESS_GROUP_ID: 'AccessGroupId-admins',
  // Every Workplane deployment knows its resource group (Terraform sets it); without it members can't start templates.
  RESOURCE_GROUP_NAME: 'team-rg'
};

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/* ---------- Fake GitHub (configuration as code) ---------- */

const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'repo');
export const FAKE_GITHUB_TOKEN = 'ghp_workplaneTestToken0123456789abcdef'; // pragma: allowlist secret
export const TEST_WEBHOOK_SECRET = 'workplane-webhook-test-secret'; // pragma: allowlist secret

/** Read a fixture folder (test/fixtures/repo/<name>) as `{ '<folder>/<rel>': content }`. */
export async function loadRepoFixture(name, folder = 'workplane') {
  const root = path.join(FIXTURES_DIR, name);
  const out = {};
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out[`${folder}/${path.relative(root, full).split(path.sep).join('/')}`] = await fs.readFile(full, 'utf8');
    }
  }
  await walk(root);
  return out;
}

/** A fetch stub that behaves like api.github.com for one repo (see src/repo/fakeGithub.js). */
export function fakeGithub(opts = {}) {
  return createFakeGithub({ repo: 'acme/workplane-config', token: FAKE_GITHUB_TOKEN, ...opts });
}

/** Env for a non-demo deployment linked to the fake repo. */
export function repoEnv(extra = {}) {
  return {
    ...PROD_ENV,
    TEAM_REPO: 'acme/workplane-config',
    TEAM_REPO_BRANCH: 'main',
    TEAM_REPO_PATH: 'workplane',
    GITHUB_TOKEN: FAKE_GITHUB_TOKEN,
    REPO_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    ...extra
  };
}

export function signWebhook(body, secret = TEST_WEBHOOK_SECRET) {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** Give a saved team catalog entry a resource group input, so members can start it (Workplane fills and locks it). */
export async function addResourceGroupInput(store, id, key = 'existing_resource_group_name') {
  const cfg = await store.getConfig();
  await store.updateConfig({
    // As if the import had read the template's real inputs (inputsSource "catalog"), so the group is classified now.
    teamCatalogDAs: cfg.teamCatalogDAs.map((d) => (d.id === id ? { ...d, inputsSource: 'catalog', variables: [...(d.variables || []), { key, label: 'Resource group', default: 'Default' }] } : d))
  });
}
