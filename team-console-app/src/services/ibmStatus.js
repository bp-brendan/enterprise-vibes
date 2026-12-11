const IBM_CLOUD_STATUS_RSS_URL = 'https://cloud.ibm.com/status/api/notifications/feed.rss';
const CACHE_TTL_MS = 2 * 60 * 1000;
const FETCH_TIMEOUT_MS = 3500;
const MAX_NOTICE_AGE_MS = 14 * 24 * 60 * 60 * 1000;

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

function parseRssOrAtomNotices(xmlText, { maxAgeMs = MAX_NOTICE_AGE_MS } = {}) {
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

    notices.push({
      tone,
      category: category || (tone === 'red' ? 'incident' : 'maintenance'),
      title: title.slice(0, 140),
      searchText: `${title} ${description}`.toLowerCase(),
      url: safeUrl
    });
  }

  return notices;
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
      if (!res.ok) return null;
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
      feedCache.set(url, { value: parsed, expiresAt: Date.now() + CACHE_TTL_MS });
      return parsed;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchLiveAppAndCloudStatus(apps = []) {
    if (config.disableLiveStatusFetch) {
      return { notices: [], appStatuses: {} };
    }

    const activeApps = Array.isArray(apps) ? apps.filter((a) => a && a.visibility !== 'excluded') : [];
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

    const ibmNotices = ibmRssResult?.kind === 'xml' ? parseRssOrAtomNotices(ibmRssResult.data) : [];
    const ibmMatchedSeen = new Set();

    for (const appItem of activeApps) {
      if (appItem.statusUrl) continue;
      const keywords = Array.isArray(appItem.statusKeywords) && appItem.statusKeywords.length
        ? appItem.statusKeywords
        : [String(appItem.name || '').toLowerCase()].filter(Boolean);
      for (const n of ibmNotices) {
        if (keywords.some((kw) => kw && n.searchText.includes(kw))) {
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
          if (!ibmMatchedSeen.has(n.title)) {
            ibmMatchedSeen.add(n.title);
            notices.push({
              tone: n.tone,
              badge: n.tone === 'red' ? `${appItem.name} Incident` : `${appItem.name} Notice`,
              title: n.title,
              url: n.url
            });
          }
        }
      }
    }

    // Surface top platform-wide active IBM Cloud incidents even if they did not match a specific keyword
    for (const n of ibmNotices.filter((item) => item.tone === 'red').slice(0, 2)) {
      if (!ibmMatchedSeen.has(n.title)) {
        ibmMatchedSeen.add(n.title);
        notices.push({
          tone: 'red',
          badge: 'IBM Cloud Incident',
          title: n.title,
          url: n.url
        });
      }
    }

    for (const appItem of customFeedApps) {
      const feed = customByUrl.get(appItem.statusUrl);
      if (!feed) continue;
      if (feed.kind === 'json') {
        const hit = classifyStatuspageJson(feed.data, appItem);
        if (hit) {
          appStatuses[appItem.id] = hit;
          notices.push({
            tone: hit.tone,
            badge: hit.label,
            title: hit.title,
            url: hit.url
          });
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
          notices.push({
            tone: top.tone,
            badge: appStatuses[appItem.id].label,
            title: top.title,
            url: top.url
          });
        }
      }
    }

    return { notices: notices.slice(0, 6), appStatuses };
  }

  async function getStatusPulse({ apps = [], appsCount = 9, scenario = 'alerts' } = {}) {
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
        checkedAt: new Date().toISOString()
      };
    }

    const [projects, liveStatus] = await Promise.all([
      projectsService.listProjects(),
      fetchLiveAppAndCloudStatus(apps)
    ]);

    const blocks = [];
    let urgentCount = 0;
    let attentionCount = 0;
    let healthyCount = 0;

    for (const p of projects) {
      if (p.statusTone === 'red') {
        urgentCount += 1;
        blocks.push({
          id: `urgent-${p.id}`,
          tone: 'red',
          projectId: p.id,
          projectName: p.name,
          badge: `${urgentCount} Urgent`,
          text: `${p.name}: ${p.status}`,
          actionType: 'outputs',
          url: p.consoleUrl
        });
      } else if (p.statusTone === 'yellow') {
        attentionCount += 1;
        const msg = p.needsAttentionState?.[0]?.message || 'needs attention';
        blocks.push({
          id: `attention-${p.id}`,
          tone: 'yellow',
          projectId: p.id,
          projectName: p.name,
          badge: `${config.demoMode ? 2 : attentionCount} Needs Attention`,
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
        actionType: 'external',
        url: n.url
      });
    }

    const operationalCount = config.demoMode ? Math.max(2, healthyCount + 1) : healthyCount;
    if (urgentCount === 0 && attentionCount === 0) {
      blocks.push({
        id: 'all-healthy',
        tone: 'green',
        badge: 'All projects & apps healthy',
        text: `${appsCount} Apps & ${operationalCount} Projects operational`,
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
      checkedAt: new Date().toISOString()
    };
  }

  return { getStatusPulse };
}
