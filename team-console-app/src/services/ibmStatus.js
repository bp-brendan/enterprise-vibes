import { safeListProjects, stateLabel } from './ibmProjects.js';
import { platformIncident } from '../outage.js';
import { buildTeamFootprint, matchNotice, otherNoticesLabel, rankMatches } from './statusMatch.js';

const IBM_CLOUD_STATUS_RSS_URL = 'https://cloud.ibm.com/status/api/notifications/feed.rss';
const CACHE_TTL_MS = 2 * 60 * 1000;
const FETCH_TIMEOUT_MS = 3500;
const MAX_NOTICE_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_FILTERED_NOTICES = 6;
const MAX_ALL_NOTICES = 12;
const MAX_RESOURCE_PROJECTS = 6;

function stripHtmlAndCdata(raw = '') {
  return String(raw)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? stripHtmlAndCdata(m[1]) : '';
}

export function parseRssOrAtomNotices(xmlText, { maxAgeMs = MAX_NOTICE_AGE_MS } = {}) {
  const notices = [];
  const itemMatches = [
    ...String(xmlText || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi),
    ...String(xmlText || '').matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)
  ];

  const now = Date.now();
  for (const m of itemMatches) {
    const block = m[1];
    const title = extractTag(block, 'title');
    if (!title) continue;
    const upper = title.toUpperCase();
    if (upper.startsWith('RESOLVED:') || upper.startsWith('COMPLETED:') || upper.startsWith('CANCELLED:')) {
      continue;
    }

    const pubRaw = extractTag(block, 'pubDate') || extractTag(block, 'updated') || extractTag(block, 'published');
    if (pubRaw) {
      const ts = Date.parse(pubRaw);
      if (Number.isFinite(ts) && now - ts > maxAgeMs) continue;
    }

    const category = extractTag(block, 'category').toLowerCase();
    const description = extractTag(block, 'description') || extractTag(block, 'summary');
    const linkHref = extractTag(block, 'link') || (block.match(/<link[^>]+href="([^"]+)"/i)?.[1] || '');
    const safeUrl = /^https:\/\//i.test(linkHref) ? linkHref : 'https://cloud.ibm.com/status';

    let tone = null;
    if (category === 'incident' || upper.includes('OUTAGE') || upper.includes('DEGRADED')) {
      tone = 'red';
    } else if (category === 'maintenance' || upper.startsWith('ACTION REQUIRED:') || upper.startsWith('PLANNED:')) {
      tone = 'yellow';
    } else {
      // Skip general informational announcements that do not require urgent action or signal outages
      continue;
    }

    const pubTs = Date.parse(pubRaw || '');
    notices.push({
      tone,
      category: category || (tone === 'red' ? 'incident' : 'maintenance'),
      title: title.slice(0, 140),
      ...(Number.isFinite(pubTs) ? { publishedAt: new Date(pubTs).toISOString() } : {}),
      searchText: `${title} ${description}`.toLowerCase(),
      url: safeUrl
    });
  }

  return notices;
}


// ---------------------------------------------------------------------------
// Team-relevance filter: keep IBM Cloud notices for the team's regions and services.
// ---------------------------------------------------------------------------

// Region code -> words that identify it in notice text (region codes, metro names, data-centre prefixes).
const IBM_REGION_PATTERNS = {
  'us-south': [/\bus-south\b/, /\bdallas\b/, /\bdal\d{2}\b/],
  'us-east': [/\bus-east\b/, /\bwashington\b/, /\bwdc\d{2}\b/],
  'ca-tor': [/\bca-tor\b/, /\btoronto\b/, /\btor\d{2}\b/],
  'ca-mon': [/\bca-mon\b/, /\bmontreal\b/, /\bmon\d{2}\b/],
  'br-sao': [/\bbr-sao\b/, /\bs[aã]o paulo\b/, /\bsao\d{2}\b/],
  'eu-gb': [/\beu-gb\b/, /\blondon\b/, /\blon\d{2}\b/],
  'eu-de': [/\beu-de\b/, /\bfrankfurt\b/, /\bfra\d{2}\b/],
  'eu-es': [/\beu-es\b/, /\bmadrid\b/, /\bmad\d{2}\b/],
  'eu-fr2': [/\beu-fr2\b/, /\bparis\b/, /\bpar\d{2}\b/],
  'jp-tok': [/\bjp-tok\b/, /\btokyo\b/, /\btok\d{2}\b/],
  'jp-osa': [/\bjp-osa\b/, /\bosaka\b/, /\bosa\d{2}\b/],
  'au-syd': [/\bau-syd\b/, /\bsydney\b/, /\bsyd\d{2}\b/],
  'in-che': [/\bin-che\b/, /\bchennai\b/, /\bche\d{2}\b/]
};

const GLOBAL_NOTICE_RE = /\b(global|all regions|multiple regions|multi-region|worldwide|all locations|all data cent(?:er|re)s)\b/;

// Platform-level services: a notice about these matters to every team.
const PLATFORM_KEYWORDS = ['ibm cloud console', 'identity and access', 'iam', 'all services', 'resource controller'];

// Services the console itself runs on (it is one of the team's deployments).
const CONSOLE_SERVICE_KEYWORDS = ['code engine', 'object storage', 'app id', 'watsonx', 'ibm cloud projects', 'deployable architecture'];

// Hints that map what a project contains (names, output keys and values) to IBM Cloud service names.
const PROJECT_SERVICE_HINTS = [
  { re: /codeengine|code.?engine|\bce[_-]/, keywords: ['code engine'] },
  { re: /\bcos\b|cos_|object.?storage|bucket|s3a?:/, keywords: ['object storage'] },
  { re: /\bvpc\b|vpc_|subnet|public_gateway|bastion|security.?group/, keywords: ['vpc', 'virtual private cloud'] },
  { re: /watsonx|granite|\bwx-|wx_/, keywords: ['watsonx'] },
  { re: /openshift|\broks\b|\bocp\b|kubernetes|\biks\b|cluster/, keywords: ['kubernetes', 'openshift'] },
  { re: /\blogs?\b|logs?_|logging/, keywords: ['cloud logs', 'log analysis', 'logging'] },
  { re: /monitoring|metrics/, keywords: ['monitoring'] },
  { re: /secrets?/, keywords: ['secrets manager'] },
  { re: /key.?protect|\bkms\b/, keywords: ['key protect'] },
  { re: /app.?id/, keywords: ['app id'] },
  { re: /schematics|terraform/, keywords: ['schematics'] },
  { re: /powervs|power.?virtual|\bpvs\b/, keywords: ['power virtual server'] },
  { re: /cloudant/, keywords: ['cloudant'] },
  { re: /postgres|redis|mongo|etcd|elasticsearch|databases?/, keywords: ['databases for'] },
  { re: /spark|analytics|dataengine|data.?engine|metastore|iceberg/, keywords: ['analytics engine', 'data engine', 'watsonx.data'] },
  { re: /transit.?gateway/, keywords: ['transit gateway'] },
  { re: /container.?registry|\bicr\b|\bcr_/, keywords: ['container registry'] }
];

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whole-word, case-insensitive keyword match ("iam" does not match "william"). */
export function textHasKeyword(text, keyword) {
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(kw)}($|[^a-z0-9])`).test(String(text || '').toLowerCase());
}

/** Region codes mentioned in a notice's text. */
export function detectNoticeRegions(text) {
  const lower = String(text || '').toLowerCase();
  const found = new Set();
  for (const [code, patterns] of Object.entries(IBM_REGION_PATTERNS)) {
    if (patterns.some((re) => re.test(lower))) found.add(code);
  }
  return found;
}

/** Service keywords suggested by the team's projects (names, configs, output keys and values). */
export function projectServiceKeywords(projects = []) {
  const keywords = new Set();
  for (const p of Array.isArray(projects) ? projects : []) {
    const text = [
      p?.name,
      ...(Array.isArray(p?.outputs) ? p.outputs.flatMap((o) => [o?.key, o?.value, o?.configName]) : [])
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    for (const hint of PROJECT_SERVICE_HINTS) {
      if (hint.re.test(text)) hint.keywords.forEach((kw) => keywords.add(kw));
    }
  }
  return Array.from(keywords);
}

function appKeywords(appItem) {
  return Array.isArray(appItem?.statusKeywords) && appItem.statusKeywords.length
    ? appItem.statusKeywords.map((k) => String(k).toLowerCase())
    : [String(appItem?.name || '').toLowerCase()].filter(Boolean);
}

/** Apps the team actually uses: Included for everyone, plus Available apps this person pinned. */
export function teamRelevantApps(apps = [], pinnedAppIds = []) {
  const pinned = new Set(Array.isArray(pinnedAppIds) ? pinnedAppIds : []);
  return (Array.isArray(apps) ? apps : []).filter(
    (a) => a && (a.visibility === 'included' || a.visibility === undefined || (a.visibility === 'available' && pinned.has(a.id)))
  );
}

/**
 * Build the team's notice context: the regions its projects use plus the deployment's own region,
 * and the services behind its Included/pinned apps, its projects and the console itself.
 */
export function buildTeamNoticeContext({ projects = [], apps = [], pinnedAppIds = [], deploymentRegion = '' } = {}) {
  const regions = new Set();
  if (deploymentRegion) regions.add(String(deploymentRegion).toLowerCase());
  for (const p of Array.isArray(projects) ? projects : []) {
    if (p?.region) regions.add(String(p.region).toLowerCase());
  }
  const relevantApps = teamRelevantApps(apps, pinnedAppIds);
  const keywords = new Set([...CONSOLE_SERVICE_KEYWORDS, ...projectServiceKeywords(projects)]);
  for (const a of relevantApps) appKeywords(a).forEach((kw) => keywords.add(kw));
  return { regions, keywords: Array.from(keywords), relevantApps };
}

/** Is this notice about one of the team's regions (or global / no specific region)? */
export function noticeInTeamRegions(notice, regions) {
  const text = notice?.searchText || `${notice?.title || ''}`.toLowerCase();
  if (GLOBAL_NOTICE_RE.test(text)) return true;
  const noticeRegions = detectNoticeRegions(text);
  if (noticeRegions.size === 0) return true;
  for (const r of noticeRegions) if (regions.has(r)) return true;
  return false;
}

/** Is this notice about a service the team uses (or the platform as a whole)? */
export function noticeMatchesTeamServices(notice, keywords) {
  const text = notice?.searchText || `${notice?.title || ''}`.toLowerCase();
  return [...keywords, ...PLATFORM_KEYWORDS].some((kw) => textHasKeyword(text, kw));
}

/** Split notices into those relevant to the team and the rest. */
export function filterNoticesForTeam(notices = [], context) {
  const kept = [];
  const hidden = [];
  for (const n of notices) {
    if (noticeInTeamRegions(n, context.regions) && noticeMatchesTeamServices(n, context.keywords)) kept.push(n);
    else hidden.push(n);
  }
  return { kept, hidden };
}

function classifyStatuspageJson(data, appItem) {
  if (!data || typeof data !== 'object') return null;
  const baseUrl = /^https:\/\//i.test(String(data?.page?.url || ''))
    ? String(data.page.url)
    : appItem.statusUrl.replace(/\/api\/v2\/summary\.json.*$/i, '');

  const components = Array.isArray(data.components) ? data.components : [];
  const activeIncidents = (Array.isArray(data.incidents) ? data.incidents : []).filter((inc) => {
    const st = String(inc?.status || '').toLowerCase();
    return st && st !== 'resolved' && st !== 'postmortem';
  });

  if (appItem.statusComponent && components.length > 0) {
    const compNeedle = appItem.statusComponent.toLowerCase();
    const matched = components.filter((c) => String(c?.name || '').toLowerCase().includes(compNeedle));
    if (matched.length > 0) {
      const major = matched.find((c) => String(c?.status || '').toLowerCase() === 'major_outage');
      if (major) {
        return {
          tone: 'red',
          label: `${appItem.name} Outage`,
          title: activeIncidents[0]?.name || `${major.name}: major outage`,
          url: activeIncidents[0]?.shortlink || baseUrl,
          source: 'statuspage'
        };
      }
      const minor = matched.find((c) =>
        ['partial_outage', 'degraded_performance', 'under_maintenance'].includes(String(c?.status || '').toLowerCase())
      );
      if (minor) {
        return {
          tone: 'yellow',
          label: `${appItem.name} Degraded`,
          title: activeIncidents[0]?.name || `${minor.name}: ${String(minor.status).replace(/_/g, ' ')}`,
          url: activeIncidents[0]?.shortlink || baseUrl,
          source: 'statuspage'
        };
      }
      return null;
    }
  }

  const indicator = String(data?.status?.indicator || '').toLowerCase();
  const description = String(data?.status?.description || '').trim();
  if (indicator === 'critical' || indicator === 'major') {
    return {
      tone: 'red',
      label: `${appItem.name} Outage`,
      title: activeIncidents[0]?.name || description || `${appItem.name} major outage`,
      url: activeIncidents[0]?.shortlink || baseUrl,
      source: 'statuspage'
    };
  }
  if (indicator === 'minor' || indicator === 'maintenance' || activeIncidents.length > 0) {
    return {
      tone: 'yellow',
      label: `${appItem.name} Degraded`,
      title: activeIncidents[0]?.name || description || `${appItem.name} degraded service`,
      url: activeIncidents[0]?.shortlink || baseUrl,
      source: 'statuspage'
    };
  }

  // Simple custom app status JSON: { status: "ok|degraded|down", message?: "...", url?: "https://..." } or { ok: false, message?: "..." }
  const customStatus = typeof data.status === 'string'
    ? data.status.trim().toLowerCase()
    : (typeof data.state === 'string' ? data.state.trim().toLowerCase() : '');
  const customMsg = String(data.message || data.title || data.description || '').trim().slice(0, 140);
  const customUrl = /^https:\/\//i.test(String(data.url || '')) ? String(data.url) : (appItem.url || baseUrl);
  if (data.ok === false || ['down', 'outage', 'critical', 'error', 'major', 'major_outage', 'unhealthy', 'failed'].includes(customStatus)) {
    return {
      tone: 'red',
      label: `${appItem.name} Outage`,
      title: customMsg || `${appItem.name} reported ${customStatus || 'an outage'}`,
      url: customUrl,
      source: 'custom-status'
    };
  }
  if (['degraded', 'warning', 'warn', 'minor', 'maintenance', 'partial_outage', 'degraded_performance', 'under_maintenance'].includes(customStatus)) {
    return {
      tone: 'yellow',
      label: `${appItem.name} Degraded`,
      title: customMsg || `${appItem.name} reported ${customStatus.replace(/_/g, ' ')}`,
      url: customUrl,
      source: 'custom-status'
    };
  }
  return null;
}

export function createStatusService(config, { projectsService, fetchImpl = globalThis.fetch } = {}) {
  const feedCache = new Map();

  async function fetchCached(url, acceptHeader = 'application/json, application/xml, */*') {
    const cached = feedCache.get(url);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetchImpl(url, {
        headers: {
          Accept: acceptHeader,
          'User-Agent': 'team-console/2.2.3'
        },
        signal: controller.signal
      });
      if (!res.ok) {
        const errResult = { kind: 'http-error', statusCode: res.status };
        feedCache.set(url, { value: errResult, at: Date.now(), expiresAt: Date.now() + CACHE_TTL_MS });
        return errResult;
      }
      const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
      const bodyText = await res.text();
      let parsed;
      if (contentType.includes('json') || bodyText.trimStart().startsWith('{')) {
        try {
          parsed = { kind: 'json', data: JSON.parse(bodyText) };
        } catch {
          parsed = { kind: 'text', data: bodyText };
        }
      } else {
        parsed = { kind: 'xml', data: bodyText };
      }
      feedCache.set(url, { value: parsed, at: Date.now(), expiresAt: Date.now() + CACHE_TTL_MS });
      return parsed;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Each project's deployed resources (capped; cached by the projects service and the IBM Cloud client). */
  async function resourcesFor(projects = []) {
    if (!projectsService?.getProjectResources) return {};
    const list = (Array.isArray(projects) ? projects : []).slice(0, MAX_RESOURCE_PROJECTS);
    const pairs = await Promise.all(list.map(async (p) => [p.id, await projectsService.getProjectResources(p.id).catch(() => null)]));
    return Object.fromEntries(pairs.filter(([, v]) => v));
  }

  /** IBM Cloud notices matched to the team (projects' resources and regions, Teamspace, apps, platform), ranked. */
  function matchNotices(notices, { projects = [], resourcesByProject = {}, apps = [] } = {}) {
    const footprint = buildTeamFootprint({
      projects,
      resourcesByProject,
      apps,
      deploymentRegion: config.region,
      extraKeywords: (p) => projectServiceKeywords([p])
    });
    return rankMatches(
      notices.map((n) => {
        const text = n.searchText || String(n.title || '').toLowerCase();
        const noticeRegions = detectNoticeRegions(text);
        return { notice: n, match: matchNotice(n, footprint, { noticeRegions, isGlobal: GLOBAL_NOTICE_RE.test(text) }), noticeRegions, isGlobal: GLOBAL_NOTICE_RE.test(text) || noticeRegions.size === 0 };
      })
    );
  }

  async function fetchLiveAppAndCloudStatus(apps = [], { context, showAll = false, projects = [] } = {}) {
    const emptyFilter = { applied: !showAll, regions: Array.from(context.regions).sort(), shown: 0, hidden: 0, matched: 0, otherLabel: '' };
    if (config.disableLiveStatusFetch) {
      return { notices: [], appStatuses: {}, noticeFilter: emptyFilter };
    }

    const activeApps = Array.isArray(apps) ? apps.filter((a) => a && a.visibility !== 'excluded') : [];
    const relevantIds = new Set(context.relevantApps.map((a) => a.id));
    const customFeedApps = activeApps.filter((a) => typeof a.statusUrl === 'string' && a.statusUrl.startsWith('https://'));

    const uniqueCustomUrls = Array.from(new Set(customFeedApps.map((a) => a.statusUrl))).slice(0, 8);
    const [ibmRssResult, ...customResults] = await Promise.all([
      fetchCached(IBM_CLOUD_STATUS_RSS_URL, 'application/rss+xml, application/xml, text/xml'),
      ...uniqueCustomUrls.map((u) => fetchCached(u))
    ]);

    const customByUrl = new Map();
    uniqueCustomUrls.forEach((u, idx) => customByUrl.set(u, customResults[idx] || null));

    const notices = [];
    const appStatuses = {};

    const allIbmNotices = ibmRssResult?.kind === 'xml' ? parseRssOrAtomNotices(ibmRssResult.data) : [];
    // App tiles only react to notices in the team's regions (unless everything was asked for).
    const regionNotices = showAll ? allIbmNotices : allIbmNotices.filter((n) => noticeInTeamRegions(n, context.regions));
    // Match each notice to what the team uses: its projects' deployed resources and regions, Teamspace, its apps.
    const resourcesByProject = allIbmNotices.length ? await resourcesFor(projects) : {};
    const ranked = matchNotices(allIbmNotices, { projects, resourcesByProject, apps: context.relevantApps });
    const matchedNotices = ranked.filter((r) => r.match.matched);
    const otherNotices = ranked.filter((r) => !r.match.matched);
    const seenTitles = new Set();

    for (const appItem of activeApps) {
      if (appItem.statusUrl) continue;
      const keywords = appKeywords(appItem);
      for (const n of regionNotices) {
        if (!keywords.some((kw) => kw && n.searchText.includes(kw))) continue;
        const prev = appStatuses[appItem.id];
        if (!prev || (prev.tone === 'yellow' && n.tone === 'red')) {
          appStatuses[appItem.id] = {
            tone: n.tone,
            label: n.tone === 'red' ? `${appItem.name} Incident` : `${appItem.name} Notice`,
            title: n.title,
            url: n.url,
            source: 'ibm-cloud-rss'
          };
        }
      }
    }

    // Matched notices as normal items, best match first ("Affects dev-sandbox-vpc · us-south"); the rest only when
    // everything was asked for, otherwise collapsed into "N other IBM Cloud notices".
    for (const { notice: n, match } of showAll ? [...matchedNotices, ...otherNotices] : matchedNotices) {
      if (seenTitles.has(n.title)) continue;
      seenTitles.add(n.title);
      const app = match.affects.find((a) => a.kind === 'app');
      const who = app ? app.name : 'IBM Cloud';
      notices.push({
        tone: n.tone,
        badge: n.tone === 'red' ? `${who} Incident` : `${who} Notice`,
        title: n.title,
        url: n.url,
        matched: match.matched,
        ...(match.label ? { detail: match.label, affects: match.affects.map(({ kind, name, region }) => ({ kind, name, region })) } : {})
      });
    }

    for (const appItem of customFeedApps) {
      const feed = customByUrl.get(appItem.statusUrl);
      if (!feed) continue;
      const listIt = showAll || relevantIds.has(appItem.id);
      if (feed.kind === 'http-error' && String(appItem.id || '').startsWith('custom-')) {
        const tone = feed.statusCode >= 500 ? 'red' : 'yellow';
        const hit = {
          tone,
          label: tone === 'red' ? `${appItem.name} Outage` : `${appItem.name} Degraded`,
          title: `Status endpoint returned HTTP ${feed.statusCode}`,
          url: appItem.url || appItem.statusUrl,
          source: 'custom-status'
        };
        appStatuses[appItem.id] = hit;
        if (listIt) {
          notices.push({ tone: hit.tone, badge: hit.label, title: hit.title, url: hit.url });
        }
      } else if (feed.kind === 'json') {
        const hit = classifyStatuspageJson(feed.data, appItem);
        if (hit) {
          appStatuses[appItem.id] = hit;
          if (listIt) {
            notices.push({
              tone: hit.tone,
              badge: hit.label,
              title: hit.title,
              url: hit.url
            });
          }
        }
      } else if (feed.kind === 'xml') {
        const parsed = parseRssOrAtomNotices(feed.data);
        if (parsed.length > 0) {
          const top = parsed.find((x) => x.tone === 'red') || parsed[0];
          appStatuses[appItem.id] = {
            tone: top.tone,
            label: top.tone === 'red' ? `${appItem.name} Incident` : `${appItem.name} Notice`,
            title: top.title,
            url: top.url,
            source: 'rss'
          };
          if (listIt) {
            notices.push({
              tone: top.tone,
              badge: appStatuses[appItem.id].label,
              title: top.title,
              url: top.url
            });
          }
        }
      }
    }

    // Incidents first, then notices.
    notices.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'red' ? -1 : 1));
    const limit = showAll ? MAX_ALL_NOTICES : MAX_FILTERED_NOTICES;
    const hidden = showAll ? 0 : otherNotices.length;
    return {
      notices: notices.slice(0, limit),
      appStatuses,
      noticeFilter: {
        applied: !showAll,
        regions: Array.from(new Set([...context.regions, ...Object.values(resourcesByProject).flatMap((r) => (r.configs || []).flatMap((c) => (c.resources || []).map((x) => String(x.region || '').toLowerCase())))])).filter((r) => r && r !== 'global').sort(),
        shown: Math.min(notices.length, limit),
        hidden,
        matched: matchedNotices.length,
        otherLabel: otherNoticesLabel(hidden)
      }
    };
  }

  async function getStatusPulse({ apps = [], appsCount = 9, scenario = 'alerts', pinnedAppIds = [], showAll = false } = {}) {
    if (config.demoMode && scenario === 'healthy') {
      return {
        scenario: 'healthy',
        blocks: [
          {
            id: 'all-healthy',
            tone: 'green',
            badge: 'All Clear',
            text: `${appsCount} Apps & 3 Projects operational — All projects & apps healthy`,
            actionType: 'console',
            url: 'https://cloud.ibm.com/status'
          }
        ],
        counts: { urgent: 0, attention: 0, healthy: 3 },
        appStatuses: {},
        noticeFilter: { applied: !showAll, regions: [], shown: 0, hidden: 0 },
        checkedAt: new Date().toISOString()
      };
    }

    const { projects, error: projectsError } = await safeListProjects(projectsService);
    const context = buildTeamNoticeContext({ projects, apps, pinnedAppIds, deploymentRegion: config.region });
    const liveStatus = await fetchLiveAppAndCloudStatus(apps, { context, showAll: Boolean(showAll), projects });

    const blocks = [];
    let urgentCount = 0;
    let attentionCount = 0;
    let healthyCount = 0;

    // An active IBM Cloud incident that touches IAM, Object Storage, App ID, Projects or Code Engine leads the pulse.
    const incident = await getPlatformIncident();
    if (incident) {
      // Counted once: the same notice may also show below as a team notice.
      if (!liveStatus.notices.some((n) => n.title === incident.title)) urgentCount += 1;
      blocks.push({ id: 'ibm-incident', tone: 'red', badge: 'IBM Cloud', text: incident.text, actionType: 'external', url: incident.url });
    }

    if (projectsError) {
      attentionCount += 1;
      blocks.push({
        id: 'projects-unavailable',
        tone: 'yellow',
        badge: 'IBM Cloud Projects',
        text: projectsError,
        actionType: 'external',
        url: 'https://cloud.ibm.com/projects'
      });
    }

    for (const p of projects) {
      if (p.statusTone === 'red') {
        urgentCount += 1;
        blocks.push({
          id: `urgent-${p.id}`,
          tone: 'red',
          projectId: p.id,
          projectName: p.name,
          badge: `${urgentCount} Urgent`,
          text: `${p.name}: ${stateLabel(p.status)}`,
          actionType: 'outputs',
          url: p.consoleUrl
        });
      } else if (p.statusTone === 'yellow') {
        attentionCount += 1;
        const msg = p.needsAttentionState?.[0]?.message || 'needs attention';
        const attnN = Array.isArray(p.needsAttentionState) && p.needsAttentionState.length > 0
          ? p.needsAttentionState.length
          : 1;
        blocks.push({
          id: `attention-${p.id}`,
          tone: 'yellow',
          projectId: p.id,
          projectName: p.name,
          badge: attnN === 1 ? '1 needs attention' : `${attnN} need attention`,
          text: `${p.name}: ${msg}`,
          actionType: 'outputs',
          url: p.consoleUrl
        });
      } else {
        healthyCount += 1;
      }
    }

    for (const n of liveStatus.notices) {
      if (n.tone === 'red') urgentCount += 1;
      else attentionCount += 1;
      blocks.push({
        id: `cloud-${blocks.length + 1}`,
        tone: n.tone,
        badge: n.badge,
        text: n.title,
        ...(n.detail ? { detail: n.detail, affects: n.affects } : {}),
        ...(typeof n.matched === 'boolean' ? { matched: n.matched } : {}),
        actionType: 'external',
        url: n.url
      });
    }

    const operationalCount = config.demoMode ? Math.max(2, healthyCount + 1) : healthyCount;
    if (urgentCount === 0 && attentionCount === 0) {
      blocks.push({
        id: 'all-healthy',
        tone: 'green',
        badge: 'All clear',
        text: projects.length === 0
          ? `No alerts for your ${appsCount} apps`
          : `${appsCount} Apps & ${operationalCount} Projects operational`,
        actionType: 'external',
        url: 'https://cloud.ibm.com/status'
      });
    } else {
      blocks.push({
        id: 'operational-summary',
        tone: 'green',
        badge: `${appsCount} Apps & ${operationalCount} Projects`,
        text: 'operational',
        actionType: 'external',
        url: 'https://cloud.ibm.com/status'
      });
    }

    return {
      scenario: config.demoMode ? scenario : 'live',
      blocks,
      counts: { urgent: urgentCount, attention: attentionCount, healthy: operationalCount },
      appStatuses: liveStatus.appStatuses,
      noticeFilter: liveStatus.noticeFilter,
      projectsError: projectsError || null,
      checkedAt: new Date().toISOString()
    };
  }

  /**
   * IBM Cloud status for AI: incidents, degradations and planned maintenance from the IBM Cloud status feed (cached
   * CACHE_TTL_MS; `ageSeconds` says how old), each with its regions, services, publish time and the team projects it
   * may affect (`affects`), and `matched` when it touches anything the team uses (its projects' resources and regions,
   * Teamspace, its apps, the platform). Matched notices come first, best match first; unrelated ones are capped.
   * Never throws.
   */
  async function getIbmCloudStatus({ projects = null, resourcesByProject = {}, apps = [], unrelatedCap = 3 } = {}) {
    let list = projects;
    if (!list) list = (await safeListProjects(projectsService).catch(() => ({ projects: [] }))).projects;
    let raw;
    let fetchedAt = Date.now();
    if (config.demoMode) {
      raw = DEMO_IBM_NOTICES.map((n) => ({ ...n, searchText: n.title.toLowerCase() }));
    } else if (config.disableLiveStatusFetch) {
      return { available: false, reason: 'IBM Cloud status checks are off in this Teamspace.', notices: [] };
    } else {
      const feed = await fetchCached(IBM_CLOUD_STATUS_RSS_URL, 'application/rss+xml, application/xml, text/xml');
      if (feed?.kind !== 'xml') return { available: false, reason: 'IBM Cloud status feed unavailable right now.', notices: [] };
      fetchedAt = feedCache.get(IBM_CLOUD_STATUS_RSS_URL)?.at || fetchedAt;
      raw = parseRssOrAtomNotices(feed.data);
    }
    // Matched the same way as the Status pulse: projects' deployed resources and regions, Teamspace, apps, platform.
    const ranked = matchNotices(raw, { projects: Array.isArray(list) ? list : [], resourcesByProject, apps });
    const notices = ranked.map(({ notice: n, match, noticeRegions, isGlobal }) => {
      const text = n.searchText || n.title.toLowerCase();
      const regions = [...noticeRegions];
      const services = PROJECT_SERVICE_HINTS.flatMap((h) => h.keywords).concat(PLATFORM_KEYWORDS).filter((kw, i, a) => a.indexOf(kw) === i && textHasKeyword(text, kw));
      const affects = match.affects.filter((a) => a.kind === 'project').map((a) => ({ project: a.name, region: a.region }));
      const kind = n.tone === 'red' ? (/degrad/.test(text) ? 'degradation' : 'incident') : 'maintenance';
      return {
        kind,
        tone: n.tone,
        title: n.title,
        url: n.url,
        ...(n.publishedAt ? { publishedAt: n.publishedAt } : {}),
        regions: isGlobal && !regions.length ? ['global'] : regions,
        services,
        matched: match.matched,
        ...(match.label ? { matchedLabel: match.label } : {}),
        affects
      };
    });
    const related = notices.filter((n) => n.matched);
    const unrelated = notices.filter((n) => !n.matched);
    return {
      available: true,
      source: 'IBM Cloud status feed',
      cachedAt: new Date(fetchedAt).toISOString(),
      ageSeconds: Math.max(0, Math.round((Date.now() - fetchedAt) / 1000)),
      notices: [...related.slice(0, MAX_ALL_NOTICES), ...unrelated.slice(0, unrelatedCap)],
      unrelatedHidden: Math.max(0, unrelated.length - unrelatedCap)
    };
  }

  /**
   * The one shared notice for an active IBM Cloud incident that may break Teamspace (IAM first), from the cached
   * status feed: { label, text, title, url, statusUrl } or null. Never throws.
   */
  async function getPlatformIncident() {
    if (config.demoMode || config.disableLiveStatusFetch) return null;
    try {
      const feed = await fetchCached(IBM_CLOUD_STATUS_RSS_URL, 'application/rss+xml, application/xml, text/xml');
      if (feed?.kind !== 'xml') return null;
      // Only incidents that are global or in this deployment's region.
      const region = String(config.region || '').toLowerCase();
      const here = parseRssOrAtomNotices(feed.data).filter((n) => {
        const text = n.searchText || n.title.toLowerCase();
        const regions = detectNoticeRegions(text);
        return regions.size === 0 || GLOBAL_NOTICE_RE.test(text) || (region && regions.has(region));
      });
      return platformIncident(here);
    } catch {
      return null;
    }
  }

  return { getStatusPulse, getIbmCloudStatus, getPlatformIncident };
}

const DEMO_IBM_NOTICES = [
  { tone: 'red', category: 'incident', title: 'Degraded performance: Code Engine app deployments in us-south (Dallas)', url: 'https://cloud.ibm.com/status', publishedAt: '2026-12-14T08:10:00.000Z' },
  { tone: 'yellow', category: 'maintenance', title: 'PLANNED: Object Storage maintenance in eu-de (Frankfurt)', url: 'https://cloud.ibm.com/status', publishedAt: '2026-12-13T12:00:00.000Z' }
];
