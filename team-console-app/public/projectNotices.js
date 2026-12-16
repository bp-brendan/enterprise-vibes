// One notices model per project: what needs attention (deploy failed, drift, other attention events, the
// self-destruct timer, IBM Cloud incidents), each with a stable id, a severity, the words to show and, when it is about
// particular resources, the diagram node ids it affects. The server builds it with the architecture (so the diagram's
// badges and legend come from it) and the project details panel shows the same list at its top, so the two always
// agree. The Status pulse's project items and the project tile's status pill come from the same list
// (pulseBlocksFromNotices, tileStatus), so all four show the same ids, counts, wording and severity. Pure: no DOM, no
// network.

import { workState } from './deployProgress.js';

export const SELF_DESTRUCT_WARN_MS = 2 * 60 * 60 * 1000;

/** A short, stable hash for ids (FNV-1a, base 36). */
function hash(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** "1h 40m", "25m", "2d 3h". */
export function humanDuration(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/** The notice id of an IBM Cloud incident: the same for every project it touches, and for its Status pulse item. */
export function incidentNoticeId(x) {
  return `incident:${hash(x?.id || `${x?.url || ''}|${x?.title || ''}`)}`;
}

const words = (t) => String(t || '').replace(/^ibm_(is_)?/, '').split('_').filter((w) => w.length > 2);

/** The nodes a drift message is about: a node named in it, else the most specific type phrase ("security group rule"). */
export function driftNodes(nodes, message) {
  const low = String(message || '').toLowerCase();
  const score = (n) => {
    const name = String(n.name || '').toLowerCase();
    if (name.length >= 4 && (low.includes(name.replace(/_/g, ' ')) || low.includes(name))) return 1000;
    const phrase = words(n.type).join(' ');
    return phrase && low.includes(phrase) ? phrase.length : 0;
  };
  const best = Math.max(0, ...nodes.map(score));
  return best ? nodes.filter((n) => score(n) === best).map((n) => n.id) : [];
}

/**
 * The project's notices, most severe first. `nodes` (diagram nodes) link drift and incidents to resources;
 * `incidents` are matched IBM Cloud notices ({ title, url, tone, kind, services, regions, matched }) and `keywordsOf`
 * gives a node's service keywords for matching them. Self-destruct warns in its last two hours.
 */
export function projectNotices(project, { nodes = [], incidents = [], keywordsOf = () => [], now = Date.now() } = {}) {
  const out = [];
  const p = project || {};
  const attention = (Array.isArray(p.needsAttentionState) ? p.needsAttentionState : [])
    .map((n) => ({ key: String(n?.event_id || ''), text: String(n?.message || n?.event_id || n || '').trim() }))
    .filter((n) => n.text);
  const failed = /fail/i.test(`${p.status || ''} ${p.statusLabel || ''}`);
  const failTitle = /undeploy|uninstall/i.test(`${p.status || ''} ${p.statusLabel || ''}`) ? 'Undeploy failed' : 'Deploy failed';
  // While a new run is under way, the last run's failure is history: it comes back only if this one fails too.
  const working = Boolean(workState(p));
  for (const a of attention) {
    if (working && !/drift/i.test(a.text) && /fail/i.test(`${a.key} ${a.text}`)) continue;
    if (/drift/i.test(a.text)) {
      out.push({ id: `drift:${hash(a.text)}`, kind: 'drift', severity: 'yellow', title: 'Drift', text: a.text.slice(0, 200), nodes: driftNodes(nodes, a.text) });
    } else if (/fail/i.test(`${a.key} ${a.text}`)) {
      out.push({ id: `failed:${a.key || hash(a.text)}`, kind: 'failed', severity: 'red', title: failTitle, text: a.text.slice(0, 200), nodes: [] });
    } else {
      out.push({ id: `attention:${a.key || hash(a.text)}`, kind: 'attention', severity: p.statusTone === 'red' ? 'red' : 'yellow', title: 'Needs attention', text: a.text.slice(0, 200), nodes: [] });
    }
  }
  if (!attention.length && !failed && p.statusTone === 'yellow') out.push({ id: 'attention:project', kind: 'attention', severity: 'yellow', title: 'Needs attention', text: String(p.statusLabel || 'Needs attention'), nodes: [] });
  if (failed && !out.some((n) => n.kind === 'failed')) out.push({ id: 'failed:project', kind: 'failed', severity: 'red', title: failTitle, text: String(p.statusLabel || 'The last deploy failed'), nodes: [] });
  const sd = p.selfDestruct;
  if (sd?.expiresAt && !sd.tornDownAt) {
    const left = new Date(sd.expiresAt).getTime() - now;
    if (Number.isFinite(left) && left < SELF_DESTRUCT_WARN_MS) {
      out.push({ id: 'self-destruct', kind: 'self-destruct', severity: left < 15 * 60 * 1000 ? 'red' : 'yellow', title: left <= 0 ? 'Self-destruct timer ran out' : `Self-destructs in ${humanDuration(left)}`, text: left <= 0 ? 'Tearing down now.' : `Torn down at ${new Date(sd.expiresAt).toISOString().slice(11, 16)} UTC unless extended.`, expiresAt: sd.expiresAt, nodes: [] });
    }
  }
  for (const x of Array.isArray(incidents) ? incidents : []) {
    if (!x?.matched || !(x.tone === 'red' || x.kind === 'incident' || x.kind === 'degradation')) continue;
    const affected = nodes.filter((n) => (x.services || []).some((s) => keywordsOf(n).includes(s)) && (!x.regions?.length || x.regions.includes('global') || x.regions.includes(n.region))).map((n) => n.id);
    const aboutProject = (x.affects || []).some((a) => a?.project === p.name);
    if (!affected.length && !aboutProject) continue;
    out.push({ id: incidentNoticeId(x), kind: 'incident', severity: 'red', title: 'IBM Cloud incident', text: String(x.title || '').slice(0, 200), url: String(x.url || ''), nodes: affected });
  }
  const rank = { red: 0, yellow: 1, blue: 2 };
  const seen = new Set();
  return out.filter((n) => (seen.has(n.id) ? false : seen.add(n.id))).sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Notice kinds that are about the project itself (the timer and IBM Cloud incidents have Status pulse items of their own). */
const PROJECT_KINDS = new Set(['failed', 'drift', 'attention']);

/**
 * The Status pulse items for a project's notices: one per failed / drift / attention notice, with the notice's id,
 * severity (tone), title (badge) and text. The self-destruct notice is the timer item (with Extend) and an incident is
 * its IBM Cloud item; both carry the same noticeId.
 */
export function pulseBlocksFromNotices(project, notices = []) {
  const p = project || {};
  return (notices || []).filter((n) => PROJECT_KINDS.has(n.kind)).map((n) => ({
    id: `notice-${p.id}-${n.id}`,
    noticeId: n.id,
    tone: n.severity,
    projectId: p.id,
    projectName: p.name,
    badge: n.title,
    text: `${p.name}: ${n.text}`,
    actionType: 'outputs',
    url: p.consoleUrl
  }));
}

/**
 * The project tile's status pill from the same notices: null for a healthy project (no pill; screen readers hear
 * "Deployed, healthy"). Otherwise the most severe notice's title and severity, "+N" when there are more, and the ids.
 * The timer has the tile's footer, so it never makes a pill. Pending, Draft or Deploying projects show their state.
 */
export function tileStatus(project, notices = []) {
  const p = project || {};
  const list = (notices || []).filter((n) => n.kind !== 'self-destruct');
  const work = workState(p);
  if (work) return { tone: 'neutral', label: work.label, title: [`Status: ${work.label}`, ...list.map((n) => `${n.title}: ${n.text}`)].join('\n'), count: list.length, ids: list.map((n) => n.id), working: true };
  if (list.length) {
    const top = list[0];
    const label = list.length > 1 ? `${top.title} +${list.length - 1}` : top.title;
    return { tone: top.severity, label, title: list.map((n) => `${n.title}: ${n.text}`).join('\n'), count: list.length, ids: list.map((n) => n.id) };
  }
  if (!p.pending && p.statusTone === 'green') return null;
  return { tone: p.statusTone || 'neutral', label: p.statusLabel || 'Draft', title: `Status: ${p.statusLabel || 'Draft'}`, count: 0, ids: [] };
}

/** Matched IBM Cloud notices from the Status pulse in the shape projectNotices takes (affects → { project }). */
export function pulseIncidents(cloudNotices = []) {
  return (cloudNotices || []).filter((n) => n && n.tone === 'red').map((n) => ({
    ...n,
    matched: n.matched !== false,
    affects: (n.affects || []).filter((a) => !a.kind || a.kind === 'project').map((a) => ({ project: a.project || a.name, region: a.region }))
  }));
}

/**
 * Status pulse blocks for this project that the notices model doesn't produce itself (today the self-destruct
 * "May not delete cleanly" warning), as notices, so the project panel shows everything the pulse shows.
 */
export function pulseOnlyNotices(projectId, blocks = [], notices = []) {
  const have = new Set(notices.map((n) => n.id));
  return (blocks || [])
    .filter((b) => b && b.projectId === projectId && String(b.id || '').startsWith('self-destruct-sticky') && !have.has(b.id))
    .map((b) => ({ id: b.id, kind: 'sticky-resources', severity: b.tone === 'red' ? 'red' : 'yellow', title: b.badge, text: b.text }));
}
