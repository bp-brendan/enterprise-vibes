import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { RECOMMENDED_ARCHITECTURES, costBadge, createCatalogService, isIbmVerified } from '../src/services/ibmCatalog.js';
import { offlineFetch, startServer } from './helpers.js';

const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', DEMO_MODE: 'false' });

/** A fake Global Catalog with `total` deployable architectures, plus named extras found by an exact search. */
function fakeGlobalCatalog({ total = 45, extras = {} } = {}) {
  const calls = [];
  const fetchImpl = async (raw) => {
    const url = new URL(raw);
    calls.push(url);
    assert.equal(url.origin, 'https://globalcatalog.cloud.ibm.com');
    const q = url.searchParams.get('q');
    assert.match(q, /^kind:solution active:true/);
    const term = q.replace('kind:solution active:true', '').trim();
    if (term && extras[term]) return Response.json({ resource_count: 1, resources: [extras[term]] });
    if (term) return Response.json({ resource_count: 0, resources: [] });
    const offset = Number(url.searchParams.get('_offset'));
    const limit = Number(url.searchParams.get('_limit'));
    const resources = [];
    for (let i = offset; i < Math.min(total, offset + limit); i += 1) {
      resources.push({ id: `sol-${i}`, name: `deploy-arch-sample-${i}`, tags: i === 0 ? ['lite'] : ['paid'], provider: { name: i % 2 ? 'IBM' : 'Acme' }, overview_ui: { en: { display_name: `Sample ${i}` } } });
    }
    return Response.json({ resource_count: total, resources });
  };
  return { fetchImpl, calls };
}

test('the public catalog search pages through the Global Catalog and caches each page for 15 minutes', async () => {
  const gc = fakeGlobalCatalog({ total: 45 });
  const svc = createCatalogService(cfg, { fetchImpl: gc.fetchImpl });
  const first = await svc.searchPublicDAs({ offset: 0, limit: 20 });
  assert.equal(first.live, true);
  assert.equal(first.total, 45);
  assert.equal(first.architectures.length, 20);
  assert.equal(first.nextOffset, 20);
  assert.equal(first.architectures[0].cost.free, true, 'a lite tag is evidence of a free plan');
  assert.equal(first.architectures[1].cost.label, 'Paid, see estimate');
  assert.equal(first.architectures[1].verified, true);
  assert.equal(first.architectures[0].verified, false);

  const last = await svc.searchPublicDAs({ offset: 40, limit: 20 });
  assert.equal(last.architectures.length, 5);
  assert.equal(last.nextOffset, null);
  assert.equal(gc.calls[1].searchParams.get('_offset'), '40');

  const calls = gc.calls.length;
  await svc.searchPublicDAs({ offset: 0, limit: 20 });
  assert.equal(gc.calls.length, calls, 'the page is cached');
  await svc.searchPublicDAs({ q: 'vpc <script>', offset: 0, limit: 20 });
  assert.equal(gc.calls.length, calls + 1);
  assert.equal(gc.calls.at(-1).searchParams.get('q'), 'kind:solution active:true vpc script');
  assert.equal((await svc.searchPublicDAs({ limit: 500 })).limit, 50, 'the page size is capped');
});

test('offline, the search falls back to the curated set, filtered and paginated', async () => {
  const svc = createCatalogService(cfg, { fetchImpl: offlineFetch });
  const all = await svc.searchPublicDAs({ limit: 3 });
  assert.equal(all.live, false);
  assert.equal(all.architectures.length, 3);
  assert.equal(all.nextOffset, 3);
  const vpc = await svc.searchPublicDAs({ q: 'vpc landing zone subnets' });
  assert.deepEqual(vpc.architectures.map((a) => a.id), ['da-vpc-landing-zone']);
});

test('the Recommended set resolves each entry by name or ID and quietly skips one that cannot be found', async () => {
  const gc = fakeGlobalCatalog({
    extras: {
      'deploy-arch-ibm-event-notifications': { id: 'en-1', name: 'deploy-arch-ibm-event-notifications', provider: { name: 'IBM' }, overview_ui: { en: { display_name: 'Event Notifications' } } }
    }
  });
  const svc = createCatalogService(cfg, { fetchImpl: gc.fetchImpl });
  const rec = await svc.recommendedDAs({ teamCatalogDAs: [{ id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc' }] });
  const names = rec.map((r) => r.name);
  assert.ok(names.includes('deploy-arch-ibm-event-notifications'), 'resolved from the live catalog');
  assert.ok(names.includes('enterprise-vibes'), 'resolved from curated data');
  assert.ok(!names.some((n) => n.includes('scc') || n.includes('security-compliance')), 'Security and Compliance Center is not in this catalog, so it is skipped');
  assert.equal(rec.length, RECOMMENDED_ARCHITECTURES.length - 1);
  assert.ok(rec.length >= 8 && rec.length <= 12);
  for (const r of rec) assert.ok(r.categories.length > 0 && r.recommended);
  assert.equal(rec.find((r) => r.name === 'deploy-arch-ibm-slz-vpc').inTeamCatalog, true);
  const calls = gc.calls.length;
  await svc.recommendedDAs();
  assert.equal(gc.calls.length, calls, 'the resolved set is cached');
});

test('the cost badge says $0 only with evidence of a free or Lite plan', () => {
  assert.deepEqual(costBadge({ pricing: 'lite' }), { free: true, label: '$0 on free plans' });
  assert.equal(costBadge({ metadata: { pricing: { type: 'free' } } }).free, true);
  assert.equal(costBadge({ tags: ['Free'] }).free, true);
  const paid = costBadge({ description: 'Free to try! $0!', costTier: '$0 Lite' });
  assert.deepEqual(paid, { free: false, label: 'Paid, see estimate', url: 'https://cloud.ibm.com/estimator' });
  assert.equal(costBadge({ metadata: { pricing: { type: 'paid', url: 'https://cloud.ibm.com/estimator/review?x=1' } } }).url, 'https://cloud.ibm.com/estimator/review?x=1');
  assert.equal(costBadge({ estimateUrl: 'http://insecure.example' }).url, 'https://cloud.ibm.com/estimator');
  assert.equal(isIbmVerified({ provider: { name: 'IBM' } }), true);
  assert.equal(isIbmVerified({ tags: ['ibm_created'] }), true);
  assert.equal(isIbmVerified({ provider: { name: 'IBMish Corp' } }), false);
  assert.equal(isIbmVerified({ provider: 'Acme' }), false);
});

test('the picker API returns Recommended on the first page, previews diagrams, and adding stays Admin-only', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const get = async (p) => (await fetch(`${srv.baseUrl}${p}`)).json();
    const page = await get('/api/catalog/public-das');
    assert.ok(page.recommended.length >= 7);
    const vibes = page.recommended.find((r) => r.name === 'enterprise-vibes');
    assert.equal(vibes.cost.free, true);
    assert.equal(vibes.verified, false);
    const watsonx = page.recommended.find((r) => r.name === 'deploy-arch-ibm-watsonx-ai');
    assert.equal(watsonx.cost.free, false, 'a curated "$0 Lite" label alone is not evidence');
    assert.equal(watsonx.verified, true);
    assert.equal((await get('/api/catalog/public-das?q=vpc')).recommended, undefined);
    const preview = await get('/api/catalog/architecture-preview?id=da-enterprise-vibes');
    assert.match(preview.architecture.diagrams[0].url, /^https:\/\/.+\.svg$/);
    assert.ok(preview.architecture.diagrams[0].caption);
  } finally {
    await srv.close();
  }
});
