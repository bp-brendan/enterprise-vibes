// One notices model per project: what needs attention (deploy failed, drift, other attention events, the
// self-destruct timer, IBM Cloud incidents), each with a stable id, a severity, the words to show and, when it is about
// particular resources, the diagram node ids it affects. The server builds it with the architecture (so the diagram's
// badges and legend come from it) and the project details panel shows the same list at its top, so the two always
// agree. Pure: no DOM, no network.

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
  for (const a of attention) {
    if (/drift/i.test(a.text)) {
      out.push({ id: `drift:${hash(a.text)}`, kind: 'drift', severity: 'yellow', title: 'Drift', text: a.text.slice(0, 200), nodes: driftNodes(nodes, a.text) });
    } else if (/fail/i.test(`${a.key} ${a.text}`)) {
      out.push({ id: `failed:${a.key || hash(a.text)}`, kind: 'failed', severity: 'red', title: 'Deploy failed', text: a.text.slice(0, 200), nodes: [] });
    } else {
      out.push({ id: `attention:${a.key || hash(a.text)}`, kind: 'attention', severity: p.statusTone === 'red' ? 'red' : 'yellow', title: 'Needs attention', text: a.text.slice(0, 200), nodes: [] });
    }
  }
  if (failed && !out.some((n) => n.kind === 'failed')) out.push({ id: 'failed:project', kind: 'failed', severity: 'red', title: 'Deploy failed', text: String(p.statusLabel || 'The last deploy failed'), nodes: [] });
  const sd = p.selfDestruct;
  if (sd?.expiresAt && !sd.tornDownAt) {
    const left = new Date(sd.expiresAt).getTime() - now;
    if (Number.isFinite(left) && left < SELF_DESTRUCT_WARN_MS) {
      out.push({ id: 'self-destruct', kind: 'self-destruct', severity: left < 15 * 60 * 1000 ? 'red' : 'yellow', title: left <= 0 ? 'Self-destruct timer ran out' : 'Self-destructs soon', text: left <= 0 ? 'Tearing down now.' : `Torn down at ${new Date(sd.expiresAt).toISOString().slice(11, 16)} UTC unless extended.`, expiresAt: sd.expiresAt, nodes: [] });
    }
  }
  for (const x of Array.isArray(incidents) ? incidents : []) {
    if (!x?.matched || !(x.tone === 'red' || x.kind === 'incident' || x.kind === 'degradation')) continue;
    const affected = nodes.filter((n) => (x.services || []).some((s) => keywordsOf(n).includes(s)) && (!x.regions?.length || x.regions.includes('global') || x.regions.includes(n.region))).map((n) => n.id);
    const aboutProject = (x.affects || []).some((a) => a?.project === p.name);
    if (!affected.length && !aboutProject) continue;
    out.push({ id: `incident:${hash(x.id || `${x.url || ''}|${x.title || ''}`)}`, kind: 'incident', severity: 'red', title: 'IBM Cloud incident', text: String(x.title || '').slice(0, 200), url: String(x.url || ''), nodes: affected });
  }
  const rank = { red: 0, yellow: 1, blue: 2 };
  const seen = new Set();
  return out.filter((n) => (seen.has(n.id) ? false : seen.add(n.id))).sort((a, b) => rank[a.severity] - rank[b.severity]);
}
