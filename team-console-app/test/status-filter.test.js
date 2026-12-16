import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import {
  buildTeamNoticeContext,
  createStatusService,
  detectNoticeRegions,
  filterNoticesForTeam,
  projectServiceKeywords,
  teamRelevantApps,
  textHasKeyword
} from '../src/services/ibmStatus.js';

const notice = (title, description = '', tone = 'red') => ({ tone, title, searchText: `${title} ${description}`.toLowerCase() });

const APPS = [
  { id: 'code-engine', name: 'Code Engine', visibility: 'included', statusKeywords: ['code engine'] },
  { id: 'cloudant', name: 'Cloudant', visibility: 'available', statusKeywords: ['cloudant'] },
  { id: 'event-streams', name: 'Event Streams', visibility: 'available', statusKeywords: ['event streams'] },
  { id: 'power', name: 'Power Virtual Server', visibility: 'excluded', statusKeywords: ['power virtual server'] }
];

const PROJECTS = [
  { id: 'p1', name: 'lake', region: 'eu-de', outputs: [{ key: 'cos_bucket', value: 'stage-lake' }] },
  { id: 'p2', name: 'net', region: 'us-east', outputs: [{ key: 'vpc_id', value: 'r014-1' }] }
];

test('detectNoticeRegions finds region codes, metro names and data-centre codes', () => {
  assert.deepEqual([...detectNoticeRegions('Degraded performance in us-south')], ['us-south']);
  assert.deepEqual([...detectNoticeRegions('Frankfurt network maintenance')], ['eu-de']);
  assert.deepEqual([...detectNoticeRegions('Hardware swap in dal10 and lon06')].sort(), ['eu-gb', 'us-south']);
  assert.equal(detectNoticeRegions('IAM token latency').size, 0);
});

test('textHasKeyword matches whole words only', () => {
  assert.equal(textHasKeyword('IAM token delays', 'iam'), true);
  assert.equal(textHasKeyword('William reported an outage', 'iam'), false);
  assert.equal(textHasKeyword('Cloud Object Storage 503s', 'object storage'), true);
});

test('projectServiceKeywords maps what projects contain to IBM Cloud services', () => {
  const kws = projectServiceKeywords(PROJECTS);
  assert.ok(kws.includes('object storage'));
  assert.ok(kws.includes('vpc'));
  assert.ok(!kws.includes('kubernetes'));
  assert.deepEqual(projectServiceKeywords([{ name: 'svc', outputs: [{ key: 'workspace-id', value: 'price-list' }] }]), []);
});

test('team apps are Included apps plus Available apps this person pinned, never Excluded ones', () => {
  assert.deepEqual(teamRelevantApps(APPS, []).map((a) => a.id), ['code-engine']);
  assert.deepEqual(teamRelevantApps(APPS, ['cloudant', 'power']).map((a) => a.id), ['code-engine', 'cloudant']);
});

test('the team context covers project regions, the deployment region, and team services', () => {
  const ctx = buildTeamNoticeContext({ projects: PROJECTS, apps: APPS, pinnedAppIds: ['cloudant'], deploymentRegion: 'us-south' });
  assert.deepEqual([...ctx.regions].sort(), ['eu-de', 'us-east', 'us-south']);
  for (const kw of ['code engine', 'cloudant', 'object storage', 'vpc', 'watsonx']) assert.ok(ctx.keywords.includes(kw), kw);
  assert.ok(!ctx.keywords.includes('event streams'), 'unpinned available app');
  assert.ok(!ctx.keywords.includes('power virtual server'), 'excluded app');
});

test('filterNoticesForTeam keeps the team’s regions and services, global notices, and platform notices', () => {
  const ctx = buildTeamNoticeContext({ projects: PROJECTS, apps: APPS, pinnedAppIds: ['cloudant'], deploymentRegion: 'us-south' });
  const keep = [
    notice('Code Engine builds failing in us-south'),
    notice('Cloudant slow writes in Frankfurt'),
    notice('Cloud Object Storage errors in all regions'),
    notice('Code Engine console degraded', 'No specific location'),
    notice('IAM token issuance delays', 'Identity and Access Management')
  ];
  const drop = [
    notice('Code Engine builds failing in jp-tok'),
    notice('Event Streams outage in us-south'),
    notice('Power Virtual Server maintenance in dal12'),
    notice('Db2 Warehouse degraded globally', 'Db2 Warehouse')
  ];
  const { kept, hidden } = filterNoticesForTeam([...keep, ...drop], ctx);
  assert.deepEqual(kept.map((n) => n.title), keep.map((n) => n.title));
  assert.deepEqual(hidden.map((n) => n.title), drop.map((n) => n.title));
});

function rss(items) {
  const date = new Date().toUTCString();
  return `<?xml version="1.0"?><rss version="2.0"><channel>${items
    .map(
      ([title, desc, category = 'incident']) =>
        `<item><title>${title}</title><description>${desc}</description><category>${category}</category><link>https://cloud.ibm.com/status?q=1</link><pubDate>${date}</pubDate></item>`
    )
    .join('')}</channel></rss>`;
}

function statusServiceWith(feed, projects = PROJECTS) {
  const cfg = loadConfig({ DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'false', IBM_REGION: 'us-south' });
  return createStatusService(cfg, {
    projectsService: { listProjects: async () => projects },
    fetchImpl: async () => new Response(feed, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } })
  });
}

test('Status pulse lists only team notices by default and everything with showAll', async () => {
  const feed = rss([
    ['Code Engine deploys failing in us-south', 'Code Engine'],
    ['Code Engine deploys failing in jp-tok', 'Code Engine'],
    ['Event Streams outage in us-south', 'Event Streams'],
    ['Planned: VPC maintenance in us-east', 'VPC', 'maintenance']
  ]);
  const svc = statusServiceWith(feed);

  const team = await svc.getStatusPulse({ apps: APPS, appsCount: 4 });
  const teamTexts = team.blocks.map((b) => b.text);
  assert.ok(teamTexts.includes('Code Engine deploys failing in us-south'));
  assert.ok(teamTexts.includes('Planned: VPC maintenance in us-east'));
  assert.equal(team.blocks.find((b) => b.text.startsWith('Planned: VPC')).detail, 'Affects net · us-east');
  assert.ok(!teamTexts.includes('Code Engine deploys failing in jp-tok'));
  assert.ok(!teamTexts.includes('Event Streams outage in us-south'));
  assert.equal(team.noticeFilter.applied, true);
  assert.equal(team.noticeFilter.hidden, 2);
  assert.equal(team.noticeFilter.otherLabel, '2 other IBM Cloud notices');
  assert.deepEqual(team.noticeFilter.regions, ['eu-de', 'us-east', 'us-south']);
  assert.equal(team.appStatuses['code-engine'].title, 'Code Engine deploys failing in us-south');

  const all = await svc.getStatusPulse({ apps: APPS, appsCount: 4, showAll: true });
  const allTexts = all.blocks.map((b) => b.text);
  for (const t of ['Code Engine deploys failing in jp-tok', 'Event Streams outage in us-south']) assert.ok(allTexts.includes(t), t);
  assert.equal(all.noticeFilter.applied, false);
  assert.equal(all.noticeFilter.hidden, 0);
});

test('an Available app’s notices reach the status pulse once it is pinned', async () => {
  const svc = statusServiceWith(rss([['Event Streams outage in us-south', 'Event Streams']]));
  const unpinned = await svc.getStatusPulse({ apps: APPS, appsCount: 4 });
  assert.ok(!unpinned.blocks.some((b) => b.text.startsWith('Event Streams')));
  const pinned = await svc.getStatusPulse({ apps: APPS, appsCount: 4, pinnedAppIds: ['event-streams'] });
  const block = pinned.blocks.find((b) => b.text.startsWith('Event Streams'));
  assert.equal(block.badge, 'Event Streams Incident');
});

test('out-of-region notices do not mark an app tile, and excluded apps never get a status', async () => {
  const svc = statusServiceWith(
    rss([
      ['Code Engine deploys failing in jp-tok', 'Code Engine'],
      ['Power Virtual Server outage in us-south', 'Power Virtual Server']
    ])
  );
  const pulse = await svc.getStatusPulse({ apps: APPS, appsCount: 4 });
  assert.equal(pulse.appStatuses['code-engine'], undefined);
  assert.equal(pulse.appStatuses.power, undefined);
  assert.deepEqual([pulse.counts.urgent, pulse.counts.attention], [0, 0]);
});

test('a legacy custom app statusUrl is ignored (feeds removed) and project attention pluralizes cleanly', async () => {
  const cfg = loadConfig({ DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'false', IBM_REGION: 'us-south' });
  const customApps = [
    {
      id: 'custom-billing',
      name: 'Billing Portal',
      url: 'https://billing.example.com/',
      statusUrl: 'https://billing.example.com/health.json',
      visibility: 'included'
    }
  ];
  const svc = createStatusService(cfg, {
    projectsService: {
      listProjects: async () => [
        { id: 'p1', name: 'One Issue', region: 'us-south', statusTone: 'yellow', needsAttentionState: [{ message: 'drift' }] },
        { id: 'p2', name: 'Two Issues', region: 'us-south', statusTone: 'yellow', needsAttentionState: [{ message: 'drift' }, { message: 'approval' }] }
      ]
    },
    fetchImpl: async (url) => {
      if (String(url).includes('billing.example.com')) {
        return new Response(JSON.stringify({ status: 'degraded', message: 'Queue latency elevated' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(rss([]), { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
    }
  });

  const pulse = await svc.getStatusPulse({ apps: customApps, appsCount: 1 });
  // One item per notice, from the project's notices model (same wording as its details panel and tile pill).
  assert.deepEqual(pulse.blocks.filter((b) => b.projectId === 'p1').map((b) => b.badge), ['Drift']);
  assert.deepEqual(pulse.blocks.filter((b) => b.projectId === 'p2').map((b) => b.badge), ['Drift', 'Needs attention']);
  assert.equal(pulse.counts.attention, 3);
  assert.equal(pulse.appStatuses['custom-billing'], undefined);
  assert.ok(!pulse.blocks.some((b) => b.badge === 'Billing Portal Degraded'));
});
