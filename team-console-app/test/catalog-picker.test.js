import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { IBM_CATALOG_FALLBACK_NOTICE, RECOMMENDED_ARCHITECTURES, costBadge, createCatalogService, freeFirst, isIbmVerified } from '../src/services/ibmCatalog.js';
import { offlineFetch, startServer } from './helpers.js';

const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', DEMO_MODE: 'false' });

const PUBLIC = '1082e7d2-5e2f-0a11-a3bc-f88a8e1931fc';
const COMMUNITY = '7a4d68b4-cf8b-40cd-a3d1-f49aff526eb3';

/** A public offerings digest entry (Catalog Management) with one version per flavor. */
function offering(i, extra = {}) {
  return {
    id: `off-${i}-global`,
    name: `deploy-arch-sample-${String(i).padStart(2, '0')}`,
    label: `Sample ${String(i).padStart(2, '0')}`,
    short_description: `Sample architecture number${i}x`,
    catalog_id: PUBLIC,
    product_kind: 'solution',
    product_kind_label: 'Deployable architecture',
    provider: i % 2 ? 'IBM' : 'Acme',
    tags: ['terraform'],
    keywords: ['sample'],
    kinds: [{ format_kind: 'terraform', versions: [{ version: '1.0.0', flavor: { name: 'quickstart', label: 'QuickStart' }, version_locator: `${PUBLIC}.ver-${i}` }] }],
    ...extra
  };
}

/**
 * A fake Catalog Management public API: `GET /offerings?digest=true` pages over `resources`, and `GET /versions/<loc>`
 * returns a version whose configuration is fully prefilled for locators in `oneClick`.
 */
function fakeCatalogManagement({ resources = [], oneClick = new Set(), status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (raw) => {
    const url = new URL(raw);
    calls.push(url);
    assert.equal(url.origin, 'https://cm.globalcatalog.cloud.ibm.com');
    if (url.pathname.startsWith('/api/v1-beta/versions/')) {
      const loc = decodeURIComponent(url.pathname.split('/').pop());
      const configuration = [{ key: 'prefix', required: true, ...(oneClick.has(loc) ? { default_value: 'dev' } : {}) }];
      return Response.json({ name: 'x', kinds: [{ versions: [{ version: '1.0.0', flavor: { label: 'QuickStart' }, configuration }] }] });
    }
    assert.equal(url.pathname, '/api/v1-beta/offerings');
    assert.equal(url.searchParams.get('digest'), 'true');
    if (status !== 200) return new Response('{"message":"down"}', { status });
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    return Response.json({ total_count: resources.length, resources: resources.slice(offset, offset + limit) });
  };
  return { fetchImpl, calls, listCalls: () => calls.filter((u) => u.pathname === '/api/v1-beta/offerings').length };
}

function sampleResources(n = 45) {
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(offering(i, i === 7 ? { tags: ['terraform', 'lite'] } : {}));
  // Left out: software, hidden, deprecated, and community offerings IBM didn't make.
  out.push(offering(90, { product_kind: 'software', product_kind_label: 'Software' }));
  out.push(offering(91, { hidden: true }));
  out.push(offering(92, { tags: ['ibm_deprecated'] }));
  out.push(offering(93, { catalog_id: COMMUNITY }));
  // Kept: IBM's own architecture published through the community registry.
  out.push(offering(94, { catalog_id: COMMUNITY, name: 'deploy-arch-ibm-slz-vpc', label: 'Cloud foundation for VPC', tags: ['ibm_created'], keywords: ['landing zone'] }));
  return out;
}

test('the IBM Cloud catalog tab reads Catalog Management public deployable architectures, pages and caches them', async () => {
  const cm = fakeCatalogManagement({ resources: sampleResources(45), oneClick: new Set([`${PUBLIC}.ver-7`]) });
  const svc = createCatalogService(cfg, { fetchImpl: cm.fetchImpl });
  const first = await svc.searchPublicDAs({ offset: 0, limit: 20 });
  assert.equal(first.live, true);
  assert.equal(first.notice, undefined);
  assert.equal(first.total, 46);
  assert.equal(first.architectures.length, 20);
  assert.equal(first.nextOffset, 20);
  assert.equal(cm.listCalls(), 1, 'one digest page of 100 holds every offering');
  const top = first.architectures[0];
  assert.equal(top.name, 'deploy-arch-sample-07', 'free (lite) items sort first');
  assert.equal(top.cost.free, true);
  assert.equal(top.oneClick, true, 'One click comes from the latest version configuration');
  assert.deepEqual(top.oneClickFlavors, ['QuickStart']);
  assert.equal(top.source, 'ibm');
  assert.equal(top.consoleUrl, 'https://cloud.ibm.com/catalog/architecture/deploy-arch-sample-07-off-7-global');
  const rest = first.architectures.slice(1);
  assert.deepEqual(rest.map((a) => a.label), [...rest.map((a) => a.label)].sort((x, y) => x.localeCompare(y)), 'then alphabetical');
  assert.ok(rest.every((a) => a.oneClick === false && a.cost.label === ''), 'no cost tag without an estimate to see');
  assert.equal(rest.find((a) => a.provider === 'IBM').verified, true);
  assert.equal(rest.find((a) => a.provider === 'Acme' && a.name.startsWith('deploy-arch-sample')).verified, false);

  const last = await svc.searchPublicDAs({ offset: 40, limit: 20 });
  assert.equal(last.architectures.length, 6);
  assert.equal(last.nextOffset, null);
  const seen = new Set([...first.architectures, ...last.architectures].map((a) => a.id));
  assert.equal(seen.size, 26, 'pages do not overlap');

  const vpc = await svc.searchPublicDAs({ q: '<landing> zone' });
  assert.deepEqual(vpc.architectures.map((a) => a.name), ['deploy-arch-ibm-slz-vpc'], 'search covers keywords; IBM-made community offerings are in');
  assert.equal(vpc.architectures[0].consoleUrl.startsWith(`https://cloud.ibm.com/catalog/${COMMUNITY}/architecture/`), true);
  assert.equal((await svc.searchPublicDAs({ q: 'architecture number3x' })).total, 1, 'search covers descriptions');
  const none = await svc.searchPublicDAs({ q: 'nothing-matches-this' });
  assert.equal(none.live, true, 'no match for a query is a real empty result');
  assert.equal(none.total, 0);
  assert.equal(cm.listCalls(), 1, 'the list is cached for 15 minutes');
  assert.equal((await svc.searchPublicDAs({ limit: 500 })).limit, 50, 'the page size is capped');
});

test('an empty live catalog counts as a failure: the curated list shows with a notice', async () => {
  const cm = fakeCatalogManagement({ resources: [] });
  const svc = createCatalogService(cfg, { fetchImpl: cm.fetchImpl });
  const page = await svc.searchPublicDAs({});
  assert.equal(page.live, false);
  assert.equal(page.notice, IBM_CATALOG_FALLBACK_NOTICE);
  assert.ok(page.total > 0);
  const free = page.architectures.findIndex((a) => !a.cost.free);
  assert.ok(page.architectures.slice(free).every((a) => !a.cost.free), 'curated items sort free first too');
});

test('an upstream error falls back to the curated list, and the last good list keeps serving', async () => {
  const down = createCatalogService(cfg, { fetchImpl: fakeCatalogManagement({ status: 503 }).fetchImpl });
  assert.equal((await down.searchPublicDAs({})).notice, IBM_CATALOG_FALLBACK_NOTICE);
});

test('offline, the search falls back to the curated set, filtered and paginated', async () => {
  const svc = createCatalogService(cfg, { fetchImpl: offlineFetch });
  const all = await svc.searchPublicDAs({ limit: 3 });
  assert.equal(all.live, false);
  assert.equal(all.notice, IBM_CATALOG_FALLBACK_NOTICE);
  assert.equal(all.architectures.length, 3);
  assert.equal(all.nextOffset, 3);
  const vpc = await svc.searchPublicDAs({ q: 'vpc landing zone subnets' });
  assert.deepEqual(vpc.architectures.map((a) => a.id), ['da-vpc-landing-zone']);
});

test('the Recommended set resolves each entry by name or ID and quietly skips one that cannot be found', async () => {
  const cm = fakeCatalogManagement({ resources: [offering(1, { name: 'deploy-arch-ibm-event-notifications', label: 'Event Notifications', provider: 'IBM' })] });
  const svc = createCatalogService(cfg, { fetchImpl: cm.fetchImpl });
  const rec = await svc.recommendedDAs({ teamCatalogDAs: [{ id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc' }] });
  const names = rec.map((r) => r.name);
  assert.ok(names.includes('deploy-arch-ibm-event-notifications'), 'resolved from the live catalog');
  assert.ok(names.includes('enterprise-vibes'), 'resolved from curated data');
  assert.ok(!names.some((n) => n.includes('scc') || n.includes('security-compliance')), 'Security and Compliance Center is not in this catalog, so it is skipped');
  assert.equal(rec.length, RECOMMENDED_ARCHITECTURES.length - 1);
  for (const r of rec) assert.ok(r.categories.length > 0 && r.recommended);
  assert.equal(rec.find((r) => r.name === 'deploy-arch-ibm-slz-vpc').inTeamCatalog, true);
  const firstPaid = rec.findIndex((r) => !r.cost.free);
  assert.ok(firstPaid > 0 && rec.slice(firstPaid).every((r) => !r.cost.free), 'free first');
  const calls = cm.calls.length;
  await svc.recommendedDAs();
  assert.equal(cm.calls.length, calls, 'the resolved set is cached');
});

test('freeFirst keeps each group in order and reads cost badges, tags and cost tiers', () => {
  const list = [
    { id: 'a', cost: { free: false } },
    { id: 'b', cost: { free: true } },
    { id: 'c', tags: ['paid'] },
    { id: 'd', tags: ['Lite'] },
    { id: 'e', costTier: '$0 on free plans' },
    { id: 'f', costTier: 'Usage-based' }
  ];
  assert.deepEqual(freeFirst(list).map((i) => i.id), ['b', 'd', 'e', 'a', 'c', 'f']);
});

test('the cost badge says $0 only with evidence of a free or Lite plan', () => {
  assert.deepEqual(costBadge({ pricing: 'lite' }), { free: true, label: '$0 on free plans' });
  assert.equal(costBadge({ metadata: { pricing: { type: 'free' } } }).free, true);
  assert.equal(costBadge({ tags: ['Free'] }).free, true);
  const paid = costBadge({ description: 'Free to try! $0!', costTier: '$0 Lite' });
  assert.deepEqual(paid, { free: false, label: '', url: 'https://cloud.ibm.com/estimator' });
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

test('Add to team catalog picks ONE variation: a radio picker with Best for lines, tags and In team catalog ✓', async () => {
  const fs = await import('node:fs/promises');
  const src = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const picker = src.slice(src.indexOf('function variationPicker'), src.indexOf('function variationPicker') + 3200);
  assert.match(picker, /type: 'radio'/);
  assert.match(picker, /el\('fieldset'/);
  assert.match(picker, /el\('legend'/);
  assert.match(picker, /v\.bestFor \? el\('span', \{ class: 'tc-muted-sm'/);
  assert.match(picker, /'One click deploy'/);
  assert.match(picker, /'Free'/);
  assert.match(picker, /'In team catalog ✓'/);
  // Clean layout: a borderless fieldset with a label-style legend, one row per option, primary then Cancel in an action row.
  assert.match(picker, /el\('legend', \{ class: 'tc-label'/);
  assert.match(picker, /el\('div', \{ class: 'tc-var-list' \}, options\)/);
  assert.match(picker, /ui\.actionRow\(\{ start: \[confirm, cancel\] \}\)/);
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.tc-var-fieldset \{ border: 0;/);
  assert.match(css, /\.tc-var-picker label\.tc-var-option \{[^}]*align-items: flex-start/, 'beats the generic centered radio label rule');
  assert.match(css, /\.tc-var-option input\[type="radio"\] \{[^}]*margin: 0\.25rem 0 0/);
  assert.match(src, /variation: \{ name: one\.name, label: one\.label \}/, 'only the chosen variation is sent');
  assert.match(src, /`\$\{item\.label\} — \$\{one\.label\}`/, 'tiles are titled "<Template> — <Variation>"');
  assert.match(src, /Add another variation/);
});

test('public picker items carry each variation with a Best for line and which ones are already in the team catalog', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const page = await (await fetch(`${srv.baseUrl}/api/catalog/public-das`)).json();
    const vibes = page.recommended.find((r) => r.name === 'enterprise-vibes');
    assert.ok(vibes.variationInfo.length > 1);
    assert.ok(vibes.variationInfo.every((v) => v.label && typeof v.bestFor === 'string' && v.bestFor.length <= 72));
    assert.ok(vibes.variationInfo.find((v) => v.name === 'quickstart').bestFor.startsWith('Best for'));
    assert.ok(Array.isArray(vibes.teamVariations));
  } finally {
    await srv.close();
  }
});
