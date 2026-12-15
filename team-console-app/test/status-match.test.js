import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { affectsLabel, buildTeamFootprint, keywordsForResourceType, matchNotice, noticeServiceLabels, otherNoticesLabel } from '../src/services/statusMatch.js';

const notice = (title, tone = 'red') => ({ tone, title, searchText: title.toLowerCase() });

const PROJECTS = [
  { id: 'p1', name: 'dev-sandbox-vpc', region: 'us-south' },
  { id: 'p2', name: 'media', region: 'eu-de' }
];
const RESOURCES = {
  p1: { configs: [{ resources: [{ type: 'ibm_is_vpc', name: 'sandbox', region: 'us-south' }, { type: 'ibm_is_subnet', name: 's1', region: 'us-south' }] }] },
  p2: { configs: [{ resources: [{ type: 'ibm_cos_bucket', name: 'media', region: 'eu-de' }, { type: 'ibm_event_widgets_queue', name: 'q', region: 'eu-de' }] }] }
};

test('the curated table maps resource types to feed names, with a fuzzy fallback for unknown types', () => {
  assert.ok(keywordsForResourceType('ibm_is_vpc').keywords.includes('vpc'));
  assert.equal(keywordsForResourceType('ibm_code_engine_app').label, 'Code Engine');
  assert.equal(keywordsForResourceType('codeengine').label, 'Code Engine', 'CRN service name');
  const fuzzy = keywordsForResourceType('ibm_event_widgets_queue');
  assert.equal(fuzzy.fuzzy, true);
  assert.ok(fuzzy.keywords.includes('event widgets'));
  assert.deepEqual(noticeServiceLabels('Degraded Code Engine and Object Storage'), ['Code Engine', 'Object Storage']);
});

test('notices match projects by deployed service type and region; Teamspace, apps and platform too', () => {
  const fp = buildTeamFootprint({ projects: PROJECTS, resourcesByProject: RESOURCES, apps: [{ id: 'ce', name: 'Cloudant', statusKeywords: ['cloudant'] }], deploymentRegion: 'us-south' });
  const at = (title, regions = [], isGlobal = false) => matchNotice(notice(title), fp, { noticeRegions: new Set(regions), isGlobal });

  const vpc = at('VPC load balancer errors in us-south', ['us-south']);
  assert.equal(vpc.matched, true);
  assert.equal(vpc.label, 'Affects dev-sandbox-vpc · us-south');

  assert.equal(at('VPC load balancer errors in jp-tok', ['jp-tok']).matched, false, 'service used, region not');
  assert.equal(at('Object Storage slow in us-east', ['us-east']).matched, false);
  assert.equal(at('Event Widgets delays in eu-de', ['eu-de']).label, 'Affects media · eu-de', 'fuzzy match');
  assert.equal(at('Code Engine builds failing in us-south', ['us-south']).label, 'Affects Teamspace · us-south');
  assert.equal(at('Cloudant slow writes in Frankfurt', ['eu-de']).label, 'Affects Cloudant · eu-de');
  assert.equal(at('IAM token delays', [], true).label, 'Affects all IBM Cloud work');
  assert.equal(at('Db2 Warehouse degraded globally', [], true).matched, false);

  // Ranking: an incident hitting a project in its region beats a global platform notice and maintenance.
  const proj = at('VPC outage in us-south', ['us-south']);
  const maint = matchNotice(notice('VPC maintenance in us-south', 'yellow'), fp, { noticeRegions: new Set(['us-south']) });
  assert.ok(proj.score > maint.score);
});

test('labels: several projects and regions, and the other-notices count', () => {
  assert.equal(
    affectsLabel([
      { kind: 'project', name: 'a', region: 'us-south' },
      { kind: 'project', name: 'b', region: 'eu-de' },
      { kind: 'project', name: 'c', region: 'eu-de' }
    ]),
    'Affects a, b +1 · us-south, eu-de'
  );
  assert.equal(otherNoticesLabel(1), '1 other IBM Cloud notice');
  assert.equal(otherNoticesLabel(0), '');
});

function rss(items) {
  const date = new Date().toUTCString();
  return `<?xml version="1.0"?><rss version="2.0"><channel>${items
    .map(([title, category = 'incident']) => `<item><title>${title}</title><description>${title}</description><category>${category}</category><link>https://cloud.ibm.com/status</link><pubDate>${date}</pubDate></item>`)
    .join('')}</channel></rss>`;
}

test('Status pulse: matched notices from deployed resources show what they affect, the rest collapse into a count', async () => {
  const cfg = loadConfig({ DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'false', IBM_REGION: 'us-south' });
  const feed = rss([
    ['Planned: VPC maintenance in jp-tok', 'maintenance'],
    ['Virtual Private Cloud degraded in us-south'],
    ['Event Streams outage in au-syd'],
    ['Power Virtual Server outage in us-south']
  ]);
  const svc = createStatusService(cfg, {
    projectsService: { listProjects: async () => PROJECTS, getProjectResources: async (id) => RESOURCES[id] },
    fetchImpl: async () => new Response(feed, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } })
  });
  const pulse = await svc.getStatusPulse({ apps: [], appsCount: 0 });
  const cloud = pulse.blocks.filter((b) => String(b.id).startsWith('cloud-'));
  assert.deepEqual(cloud.map((b) => b.text), ['Virtual Private Cloud degraded in us-south']);
  assert.equal(cloud[0].detail, 'Affects dev-sandbox-vpc · us-south');
  assert.equal(cloud[0].matched, true);
  assert.equal(pulse.noticeFilter.hidden, 3);
  assert.equal(pulse.noticeFilter.otherLabel, '3 other IBM Cloud notices');

  const all = await svc.getStatusPulse({ apps: [], appsCount: 0, showAll: true });
  const allCloud = all.blocks.filter((b) => String(b.id).startsWith('cloud-'));
  assert.equal(allCloud.length, 4);
  assert.equal(allCloud.filter((b) => b.matched === false).length, 3);

  const st = await svc.getIbmCloudStatus({ projects: PROJECTS, resourcesByProject: RESOURCES });
  assert.equal(st.notices[0].matched, true);
  assert.deepEqual(st.notices[0].affects, [{ project: 'dev-sandbox-vpc', region: 'us-south' }]);
  assert.ok(st.notices.slice(1).every((n) => n.matched === false));
});
