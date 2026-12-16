import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import {
  EXPIRES_TAG,
  OWNER_TAG,
  ephemeralPolicy,
  extendedExpiry,
  formatExpiry,
  ownerHash,
  parseExpiry,
  resolveTtl,
  selfDestructFromTags,
  selfDestructPulseBlocks,
  stickyResourcesFromState,
  ttlChoices
} from '../src/ephemeral.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { PROD_ENV, TEST_SESSION_SECRET, addResourceGroupInput, fakeIamService, jsonResponse, startServer } from './helpers.js';

const HOUR = 60 * 60 * 1000;

test('expiry tags are ISO UTC at minute precision and parse back even when IBM Cloud lower-cases them', () => {
  assert.equal(formatExpiry(new Date('2026-12-14T09:59:10Z')), '2026-12-14T10:00Z');
  assert.equal(parseExpiry('2026-12-14t10:00z').toISOString(), '2026-12-14T10:00:00.000Z');
  assert.equal(parseExpiry('soon'), null);
  const sd = selfDestructFromTags(['env:dev', `${EXPIRES_TAG}:2026-12-14t10:00z`, `${OWNER_TAG}:abc`]);
  assert.equal(sd.expiresAt, '2026-12-14T10:00:00.000Z');
  assert.equal(sd.owner, 'abc');
  assert.equal(selfDestructFromTags(['env:dev']), null, 'no expiry tag, no timer');
});

test('the owner tag is an opaque hash, never the email', () => {
  const h = ownerHash('secret', 'Alice@Corp.example');
  assert.equal(h, ownerHash('secret', 'alice@corp.example'));
  assert.match(h, /^[0-9a-f]{20}$/);
  assert.ok(!h.includes('alice'));
  assert.notEqual(h, ownerHash('other-secret', 'alice@corp.example'));
});

test('policy supersedes the member’s choice: max clamps, Never only when allowed', () => {
  const pol = ephemeralPolicy({ ephemeral: { defaultTtlHours: 500, maxTtlHours: 72, allowNever: false, maxActivePerUser: 2 } });
  assert.equal(pol.defaultTtlHours, 72, 'the default never exceeds the max');
  assert.deepEqual(ttlChoices(pol).map((c) => c.id), ['24h', '72h', 'custom']);
  assert.deepEqual(resolveTtl({ choice: '7d' }, pol), { never: false, hours: 72, clamped: true });
  assert.equal(resolveTtl({ choice: 'never' }, pol).hours, 72, 'Never falls back to the default when not allowed');
  assert.equal(resolveTtl({ choice: 'custom', customHours: 5 }, pol).hours, 5);
  const open = ephemeralPolicy({ ephemeral: { allowNever: true } });
  assert.equal(resolveTtl({ choice: 'never' }, open).never, true);
  assert.ok(ttlChoices(open).some((c) => c.id === 'never'));
});

test('Extend +24h is bounded by the max timer', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  const pol = ephemeralPolicy({ ephemeral: { maxTtlHours: 30 } });
  assert.equal(extendedExpiry('2026-12-12T11:00:00Z', pol, now).toISOString(), '2026-12-13T11:00:00.000Z');
  assert.equal(extendedExpiry('2026-12-13T08:00:00Z', pol, now).toISOString(), '2026-12-13T16:00:00.000Z', 'capped at now + max');
});

test('sticky resources: kms keys, VPCs, registry namespaces and buckets without force_delete', () => {
  const state = {
    resources: [
      { mode: 'managed', type: 'ibm_cos_bucket', name: 'logs', instances: [{ attributes: { force_delete: true } }] },
      { mode: 'managed', type: 'ibm_cos_bucket', name: 'data', instances: [{ attributes: { force_delete: false } }] },
      { mode: 'managed', type: 'ibm_is_vpc', name: 'vpc', instances: [{ attributes: {} }] },
      { mode: 'data', type: 'ibm_kms_key', name: 'lookup', instances: [{}] },
      { mode: 'managed', type: 'ibm_resource_group', name: 'rg', instances: [{}] }
    ]
  };
  assert.deepEqual(stickyResourcesFromState(state), [{ type: 'ibm_cos_bucket', name: 'data' }, { type: 'ibm_is_vpc', name: 'vpc' }]);
});

test('Status pulse: 2-hour warning with Extend for the owner, failed teardown with the transaction ID, nothing when off', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  const projects = [
    { id: 'a', name: 'soon', consoleUrl: 'https://cloud.ibm.com/projects/a', selfDestruct: { expiresAt: new Date(now.getTime() + 100 * 60 * 1000).toISOString(), owner: 'me' } },
    { id: 'b', name: 'later', selfDestruct: { expiresAt: new Date(now.getTime() + 5 * HOUR).toISOString(), owner: 'me' } },
    { id: 'c', name: 'stuck', consoleUrl: 'https://cloud.ibm.com/projects/c', selfDestruct: { expiresAt: new Date(now.getTime() - HOUR).toISOString(), owner: 'x', teardownFailedAt: 'x', teardownTransactionId: 'txn-123' } },
    { id: 'd', name: 'gone', selfDestruct: { expiresAt: new Date(now.getTime() - 3 * HOUR).toISOString(), tornDownAt: '2026-12-12T07:00:00.000Z' } }
  ];
  const blocks = selfDestructPulseBlocks({ projects, mode: 'on', now, viewerOwner: 'me', sticky: { a: [{ type: 'ibm_is_vpc', name: 'v' }] } });
  const warn = blocks.find((b) => b.id === 'self-destruct-a');
  assert.equal(warn.actionType, 'extend');
  assert.match(warn.badge, /Self-destructs in 1h 40m/);
  assert.ok(blocks.some((b) => b.id === 'self-destruct-sticky-a' && /ibm_is_vpc/.test(b.text)));
  const failed = blocks.find((b) => b.id === 'teardown-failed-c');
  assert.equal(failed.tone, 'red');
  assert.equal(failed.badge, 'Teardown failed');
  assert.equal(failed.transactionId, 'txn-123');
  assert.ok(!blocks.some((b) => b.projectId === 'b' || b.projectId === 'd'));
  // With the policy, Extend says what it would add: capped at now + max, 0 once at the max.
  const pol = { defaultTtlHours: 2, maxTtlHours: 4, allowNever: false, maxActivePerUser: 3 };
  const capped = selfDestructPulseBlocks({ projects, mode: 'on', now, viewerOwner: 'me', policy: pol }).find((b) => b.id === 'self-destruct-a');
  assert.equal(capped.extendHours, 2);
  assert.equal(capped.maxTtlHours, 4);
  const atMax = selfDestructPulseBlocks({ projects, mode: 'on', now, viewerOwner: 'me', policy: { ...pol, maxTtlHours: 1 } }).find((b) => b.id === 'self-destruct-a');
  assert.equal(atMax.extendHours, 0);
  assert.equal(selfDestructPulseBlocks({ projects, mode: 'on', now, viewerOwner: 'someone-else' }).find((b) => b.id === 'self-destruct-a').actionType, 'outputs');
  assert.deepEqual(selfDestructPulseBlocks({ projects, mode: 'off', now }), []);
});

test('projects read their timer from IBM Cloud tags only when teardown is on', async () => {
  const calls = [];
  const fetchImpl = async (raw) => {
    const url = String(raw);
    calls.push(url);
    if (url.endsWith('/v1/projects?limit=100')) return jsonResponse({ projects: [{ id: 'p1', resource_group_id: 'rg-team', crn: 'crn:v1:bluemix:public:project:us-south:a/acc:p1::', definition: { name: 'sandbox' } }] });
    if (url.includes('/configs?')) return jsonResponse({ configs: [{ id: 'c1', state: 'deployed', definition: { name: 'cfg' } }] });
    if (url.startsWith('https://tags.global-search-tagging.cloud.ibm.com/v3/tags?')) return jsonResponse({ items: [{ name: `${EXPIRES_TAG}:2026-12-14t10:00z` }, { name: `${OWNER_TAG}:abc` }] });
    return jsonResponse({}, 404);
  };
  const iamClient = { isConfigured: () => true, getAccessToken: async () => 'tok' };
  const on = createProjectsService(loadConfig({ DEMO_MODE: 'false', RESOURCE_GROUP_ID: 'rg-team', EPHEMERAL_TEARDOWN_MODE: 'on' }), { iamClient, fetchImpl });
  const [p] = await on.listProjects();
  assert.equal(p.expiresAt, '2026-12-14T10:00:00.000Z');
  assert.deepEqual(p.configs, [{ id: 'c1', name: 'cfg', state: 'deployed', unread: true }]);
  calls.length = 0;
  const off = createProjectsService(loadConfig({ DEMO_MODE: 'false', RESOURCE_GROUP_ID: 'rg-team' }), { iamClient, fetchImpl });
  const [q] = await off.listProjects();
  assert.equal(q.expiresAt, undefined);
  assert.ok(!calls.some((u) => u.includes('global-search-tagging')), 'no tagging calls while teardown is off');
});

/** A fake Projects service that remembers tags. */
function fakeProjects() {
  const projects = [];
  const tagCalls = [];
  return {
    projects,
    tagCalls,
    listProjects: async () => projects.map((p) => {
      const sd = selfDestructFromTags(p.tags);
      return sd ? { ...p, expiresAt: sd.expiresAt, selfDestruct: sd } : { ...p };
    }),
    createProject: async ({ name }) => {
      const p = { id: `p-${projects.length + 1}`, crn: `crn:p${projects.length + 1}`, name, region: 'us-south', tags: [], outputs: [] };
      projects.push(p);
      return { ...p };
    },
    attachTags: async (id, tags) => {
      tagCalls.push(['attach', id, tags]);
      projects.find((p) => p.id === id).tags.push(...tags);
    },
    detachTags: async (id, tags) => {
      tagCalls.push(['detach', id, tags]);
      const p = projects.find((x) => x.id === id);
      p.tags = p.tags.filter((t) => !tags.includes(t));
    },
    stickyResources: async () => []
  };
}

async function timerServer(env = {}) {
  const projectsService = fakeProjects();
  const srv = await startServer({ ...PROD_ENV, EPHEMERAL_TEARDOWN_MODE: 'on', ...env }, { iamService: fakeIamService({ resolveMembership: async (e) => (e === 'admin@corp.example' ? 'admin' : 'user') }), projectsService });
  const admin = srv.cookieFor('admin@corp.example', 'admin');
  const user = srv.cookieFor('user@corp.example', 'user');
  const call = (cookie, method, path, body) =>
    fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { srv, projectsService, admin, user, call };
}

test('only templates an Admin allowed get a timer; tags carry the expiry and an opaque owner; limits apply', async () => {
  const { srv, projectsService, admin, user, call } = await timerServer();
  try {
    assert.equal((await call(admin, 'POST', '/api/catalog/team-das', { id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc', label: 'VPC Landing Zone' })).status, 201);
    await addResourceGroupInput(srv.store, 'da-vpc-landing-zone');
    const create = (name, choice = '7d') => call(user, 'POST', '/api/projects', { name, offeringId: 'da-vpc-landing-zone', catalogId: 'ibm-cloud-curated', selfDestruct: { choice } });

    let res = await create('not-yet');
    assert.equal(res.status, 400, 'a template that does not allow it refuses the timer');
    assert.equal(projectsService.projects.length, 0, 'and creates nothing');

    assert.equal((await call(user, 'PATCH', '/api/catalog/team-das/da-vpc-landing-zone', { ephemeral: true })).status, 403, 'Admins only');
    assert.equal((await call(admin, 'PATCH', '/api/catalog/team-das/da-vpc-landing-zone', { ephemeral: true })).status, 200);
    const cat = await (await call(user, 'GET', '/api/catalog')).json();
    assert.equal(cat.privateOfferings.find((o) => o.id === 'da-vpc-landing-zone').ephemeralReady, true);
    assert.equal(cat.selfDestruct.mode, 'on');

    assert.equal((await call(admin, 'PUT', '/api/config', { ephemeral: { maxTtlHours: 48, maxActivePerUser: 1 } })).status, 200);
    res = await create('sandbox-one');
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.match(body.notice, /capped at 48 hours/);
    const [, , tags] = projectsService.tagCalls[0];
    const expires = tags.find((t) => t.startsWith(`${EXPIRES_TAG}:`));
    assert.match(expires, /^workplane-expires-at:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/);
    const hours = (parseExpiry(expires.split(':').slice(1).join(':')).getTime() - Date.now()) / HOUR;
    assert.ok(hours > 47.9 && hours <= 48.1);
    const owner = tags.find((t) => t.startsWith(`${OWNER_TAG}:`));
    assert.equal(owner, `${OWNER_TAG}:${ownerHash(TEST_SESSION_SECRET, 'user@corp.example')}`);
    assert.ok(!tags.join(' ').includes('corp.example'), 'never the email');

    // The picker learns the limit and the member's own usage up front (a count only), and whether values are locked.
    const after = (await (await call(user, 'GET', '/api/catalog')).json()).selfDestruct;
    assert.deepEqual(after.usage, { mine: 1, limit: 1 });
    assert.equal(after.locked.maxTtlHours, false);
    assert.ok(!JSON.stringify(after).includes('corp.example'), 'no emails or owner hashes');

    res = await create('sandbox-two');
    assert.equal(res.status, 409, 'max sandboxes per person');

    // Extend: the owner or an Admin, never someone else.
    const id = projectsService.projects[0].id;
    assert.equal((await call(srv.cookieFor('admin@corp.example', 'admin'), 'POST', `/api/projects/${id}/extend`)).status, 409, 'already at the 48-hour cap');
    await call(admin, 'PUT', '/api/config', { ephemeral: { maxTtlHours: 168 } });
    const other = srv.cookieFor('other@corp.example', 'user');
    assert.equal((await call(other, 'POST', `/api/projects/${id}/extend`)).status, 403);
    res = await call(user, 'POST', `/api/projects/${id}/extend`);
    assert.equal(res.status, 200);
    const ext = await res.json();
    assert.ok(new Date(ext.expiresAt).getTime() - Date.now() > 71 * HOUR);
    assert.deepEqual(projectsService.tagCalls.slice(-2).map((c) => c[0]), ['detach', 'attach'], 'old expiry off, new one on');
  } finally {
    await srv.close();
  }
});

test('with teardown off no template offers a timer and a requested one is ignored', async () => {
  const { srv, projectsService, admin, user, call } = await timerServer({ EPHEMERAL_TEARDOWN_MODE: 'off' });
  try {
    await call(admin, 'POST', '/api/catalog/team-das', { id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc' });
    await addResourceGroupInput(srv.store, 'da-vpc-landing-zone');
    const cat = await (await call(user, 'GET', '/api/catalog')).json();
    assert.equal(cat.selfDestruct, undefined);
    const res = await call(user, 'POST', '/api/projects', { name: 'plain', offeringId: 'da-vpc-landing-zone', selfDestruct: { choice: '24h' } });
    assert.equal(res.status, 201);
    assert.equal(projectsService.tagCalls.length, 0);
  } finally {
    await srv.close();
  }
});

test('the fleet policy can lock the timer limits', async () => {
  const policy = JSON.stringify({ defaults: { 'ephemeral.maxTtlHours': 24 }, locked: ['ephemeral.maxTtlHours'] });
  const { srv, admin, call } = await timerServer({ FLEET_POLICY: policy });
  try {
    await srv.fleetPolicyReady;
    const res = await call(admin, 'PUT', '/api/config', { ephemeral: { maxTtlHours: 100 } });
    assert.equal(res.status, 403);
    assert.match((await res.json()).error, /locked by the Platform Team/);
    const cfg = await (await call(admin, 'GET', '/api/config')).json();
    assert.equal(cfg.ephemeral.maxTtlHours, 24);
  } finally {
    await srv.close();
  }
});

test('project tiles tick from expiresAt in the browser: one shared timer, paused when hidden, quiet to screen readers', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /document\.addEventListener\('visibilitychange', scheduleCountdowns\)/);
  assert.match(app, /document\.visibilityState === 'hidden'/);
  assert.match(app, /'aria-live': 'off'/);
  assert.doesNotMatch(app, /under 2 hours|Under 15 minutes|Under 2 hours|Extend \+24h to keep it/, 'just the countdown, no threshold words');
  assert.match(app, /node\.setAttribute\('aria-label', `\$\{node\.dataset\.projectName\}: /, 'the full sentence in the aria-label');
  assert.match(app, /if \(block\) line\._extend = extendButton\(block\);/, 'Extend on the tile only when the server offers it');
  assert.match(app, /finalHour \? 1000 : 60_000/);
  assert.match(app, /'Torn down'/);
  assert.match(app, /'Self-destruct timer'/);
  assert.match(app, /text: 'Extend',/);
  assert.match(app, /'aria-label': atMax \? `Extend: already at your team's longest timer/, 'disabled with the reason at the max');
  assert.match(app, /of \$\{usage\.limit\} sandboxes running/, 'the sandbox limit shows before Start');
  assert.match(app, /Locked by Platform Team/);
  assert.match(app, /'Allow self-destruct timer'/);
  assert.doesNotMatch(app.slice(app.indexOf('function scheduleCountdowns')), /^\s*api\('\/api\/projects'\)/m, 'no server polling for the countdown');
});

test('a Team Catalog spec offering marked ephemeral (the demo flavor starters) allows the timer', async () => {
  const projectsService = fakeProjects();
  const starter = { id: 'off-1', privateOfferingId: 'off-1', name: 'serverless-ai-starter', label: '$0 Serverless AI starter', catalogId: 'cat-1', tags: [], variables: [{ key: 'resource_group_name', default: '' }] };
  const catalogService = { getTeamCatalog: async () => ({ privateOfferings: [{ ...starter }], ibmArchitectures: [] }), syncRepoOfferings: async () => ({ synced: false }) };
  const srv = await startServer({ ...PROD_ENV, EPHEMERAL_TEARDOWN_MODE: 'on' }, { iamService: fakeIamService({ resolveMembership: async () => 'user' }), projectsService, catalogService });
  try {
    const user = srv.cookieFor('user@corp.example', 'user');
    const call = (method, p, body) => fetch(`${srv.baseUrl}${p}`, { method, headers: { Cookie: user, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const create = (name) => call('POST', '/api/projects', { name, offeringId: 'off-1', catalogId: 'cat-1', selfDestruct: { choice: '24h' } });
    assert.equal((await create('before')).status, 400, 'not allowed until the spec marks it');
    await srv.store.saveCatalogSpec({ offerings: [{ name: 'serverless-ai-starter', label: 'x', source: 'https://github.com/a/b/archive/v1.0.0.tar.gz', version: '1.0.0', ephemeral: true }] });
    const cat = await (await call('GET', '/api/catalog')).json();
    assert.equal(cat.privateOfferings[0].ephemeralReady, true);
    assert.equal((await create('after')).status, 201);
    assert.ok(projectsService.tagCalls[0][2].some((t) => t.startsWith(`${EXPIRES_TAG}:`)));
  } finally {
    await srv.close();
  }
});

test('Never is allowed by default; an explicit false is kept', () => {
  assert.equal(ephemeralPolicy({}).allowNever, true);
  assert.equal(ephemeralPolicy({ ephemeral: {} }).allowNever, true);
  assert.equal(ephemeralPolicy({ ephemeral: { allowNever: false } }).allowNever, false);
});
