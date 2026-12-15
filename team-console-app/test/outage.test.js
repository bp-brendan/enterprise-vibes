import test from 'node:test';
import assert from 'node:assert/strict';
import { asOutage, createOutageTracker, outageMessage, platformIncident, serviceFetch, wrapIamClient, OUTAGE_CODE } from '../src/outage.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const IAM_ENV = { ...PROD_ENV, IBMCLOUD_API_KEY: 'test-key-not-real' }; // pragma: allowlist secret

function iamDownFetch(kind) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET' });
    if (String(url).includes('/identity/token')) {
      if (kind === 'timeout') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      return new Response('{"errorMessage":"down"}', { status: 503, headers: { 'Content-Type': 'application/json', 'transaction-id': 'iam-txn-9' } });
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  fn.calls = calls;
  return fn;
}

for (const kind of ['503', 'timeout']) {
  test(`IAM ${kind}: projects say plainly that IBM Cloud sign-in (IAM) is down, Admins also get the upstream status`, async () => {
    const ibmFetch = iamDownFetch(kind);
    const srv = await startServer(IAM_ENV, { ibmFetch, outageRetryDelayMs: 0, iamRetryWindowMs: 0, iamService: fakeIamService() });
    const get = async (who, role) => {
      const res = await fetch(`${srv.baseUrl}/api/projects`, { headers: { Cookie: srv.cookieFor(who, role) } });
      return { status: res.status, data: await res.json() };
    };
    try {
      const admin = await get(ADMIN, 'admin');
      assert.equal(admin.status, 503);
      assert.equal(admin.data.error, outageMessage('iam', 'Workplane'));
      assert.match(admin.data.error, /IBM Cloud sign-in \(IAM\) isn’t responding right now, so Workplane can’t reach your projects\. This is on IBM Cloud’s side/);
      assert.equal(admin.data.outage, true);
      assert.equal(admin.data.statusUrl, 'https://cloud.ibm.com/status');
      assert.equal(admin.data.upstream.status, kind === 'timeout' ? 0 : 503);
      if (kind === '503') assert.equal(admin.data.upstream.transactionId, 'iam-txn-9');
      const member = await get(USER, 'user');
      assert.equal(member.data.error, admin.data.error);
      assert.equal(member.data.upstream, undefined);
      // The token exchange was retried once before giving up.
      assert.ok(ibmFetch.calls.filter((c) => c.url.includes('/identity/token')).length >= 2);
    } finally {
      await srv.close();
    }
  });
}

test('serviceFetch retries an idempotent read once, never a write', async () => {
  let n = 0;
  const flaky = async () => (++n === 1 ? new Response('', { status: 502 }) : new Response('ok', { status: 200 }));
  const res = await serviceFetch(flaky, 'projects', { retryDelayMs: 0 })('https://x/v1/projects');
  assert.equal(res.status, 200);
  assert.equal(n, 2);
  let posts = 0;
  const down = async () => (posts++, new Response('', { status: 503 }));
  const tracker = createOutageTracker();
  const r2 = await serviceFetch(down, 'projects', { retryDelayMs: 0, tracker })('https://x/v1/projects', { method: 'POST' });
  assert.equal(r2.status, 503);
  assert.equal(posts, 1);
  assert.equal(tracker.recent('projects').status, 503);
});

test('asOutage names the service for upstream 5xx and leaves 4xx alone', () => {
  const cos = asOutage({ upstream: { service: 'IBM Cloud Object Storage', status: 503 } }, 'Workplane');
  assert.equal(cos.code, OUTAGE_CODE);
  assert.match(cos.message, /^IBM Cloud Object Storage isn’t responding right now/);
  assert.equal(asOutage({ upstream: { service: 'IBM Cloud Projects', status: 404 } }), null);
  assert.equal(asOutage(new Error('boom')), null);
});

test('wrapIamClient keeps other errors as they are', async () => {
  const tracker = createOutageTracker();
  const client = wrapIamClient({ getAccessToken: async () => { throw new Error('no profile'); }, isConfigured: () => true }, tracker, 'Workplane');
  await assert.rejects(client.getAccessToken(), /no profile/);
  tracker.fail('iam', { status: 500 });
  await assert.rejects(client.getAccessToken(), (err) => err.code === OUTAGE_CODE);
  assert.equal(client.isConfigured(), true);
});

const FEED = `<?xml version="1.0"?><rss><channel>
<item><title>PLANNED: Object Storage maintenance in eu-de</title><category>maintenance</category><link>https://cloud.ibm.com/status</link></item>
<item><title>Identity and Access Management (IAM) token requests failing</title><category>incident</category><description>Users may see failures getting IAM tokens in all regions.</description><link>https://cloud.ibm.com/status?incident=1</link></item>
</channel></rss>`;

test('an active IAM incident in the IBM Cloud status feed becomes the shared notice and leads Status pulse', async () => {
  const feedFetch = async () => new Response(FEED, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
  const svc = createStatusService({ region: 'us-south' }, { projectsService: { listProjects: async () => [] }, fetchImpl: feedFetch });
  const incident = await svc.getPlatformIncident();
  assert.equal(incident.label, 'IAM');
  assert.equal(incident.text, 'IBM Cloud is having trouble with IAM — some actions may fail');
  assert.equal(incident.url, 'https://cloud.ibm.com/status?incident=1');
  const pulse = await svc.getStatusPulse({ apps: [], appsCount: 0, scenario: 'live' });
  assert.equal(pulse.blocks[0].id, 'ibm-incident');
  assert.equal(pulse.blocks[0].tone, 'red');
  assert.equal(platformIncident([{ tone: 'yellow', category: 'maintenance', title: 'IAM maintenance' }]), null);
});

test('/api/broadcast carries the IBM Cloud incident separately from team broadcasts', async () => {
  const incident = { label: 'IAM', text: 'IBM Cloud is having trouble with IAM — some actions may fail', title: 'IAM degraded', url: 'https://cloud.ibm.com/status', statusUrl: 'https://cloud.ibm.com/status' };
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), statusService: { getStatusPulse: async () => ({ blocks: [] }), getPlatformIncident: async () => incident } });
  try {
    const res = await fetch(`${srv.baseUrl}/api/broadcast`, { headers: { Cookie: srv.cookieFor(USER, 'user') } });
    const data = await res.json();
    assert.deepEqual(data.ibmIncident, incident);
    assert.equal(data.broadcast, null);
  } finally {
    await srv.close();
  }
});

test('app.js shows the IBM Cloud notice (not dismissable, can shrink) and the status link for outage errors', async () => {
  const fs = await import('node:fs/promises');
  const src = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /function ibmNoticeBanner\(\)/);
  assert.match(src, /IBM Cloud status ↗/);
  assert.match(src, /if \(data\?\.outage\)/);
});
