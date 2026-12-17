import { activityHeadline } from '../../public/activityText.js';
import { activityTypes } from '../../public/activityTypes.js';
import { canViewActivity, memberEntries } from '../activityView.js';

/**
 * Rows for each card source, read from the same services as the rest of Workplane and as one viewer sees them. Every
 * reader returns { rows, partial?, missing?, since?, unavailable? } and nothing here widens what that person already sees:
 * - activity goes through the member view (hidden types, Admins only, own actions);
 * - outputs marked sensitive never give their value;
 * - status is the viewer's own Status pulse; the allowance is theirs and the team's totals, never another person's.
 */
const tone = (p) => {
  if (p.deployment?.active) return 'deploying';
  if (p.deployment?.stage === 'failed' || /fail/i.test(String(p.status || p.statusLabel || ''))) return 'failed';
  return { red: 'failed', yellow: 'attention', green: 'healthy' }[p.statusTone] || 'draft';
};
const personName = (name) => (String(name || '').includes('@') ? 'A teammate' : String(name || '') || 'Workplane');
/** An owner that couldn't be looked up yet isn't the same as none. */
const ownerOf = (p) => (p.owner?.name ? personName(p.owner.name) : p.ownerUnread ? 'Unknown' : 'Nobody');
/** How many projects couldn't be read, when any. */
const unread = (list) => { const missing = list.filter((p) => p.configsUnavailable).length; return missing ? { partial: true, missing } : {}; };

export function createCardSources({ listProjects, statusPulse, auditLog, teamCatalog, allowance, now = () => Date.now() }) {
  /** One reader per request: each source is read at most once, however many cards use it. */
  return function forViewer({ session, cfg }) {
    const admin = session?.role === 'admin';
    const cache = new Map();
    const once = (key, fn) => {
      if (!cache.has(key)) cache.set(key, fn());
      return cache.get(key);
    };
    const projects = () => once('projects', () => listProjects());
    const read = {
      async projects() {
        const list = await projects();
        return {
          rows: list.map((p) => ({ projectId: p.id, project: p.name, status: p.configsUnavailable ? null : tone(p), state: p.configsUnavailable ? "Can't be read" : p.deployment?.active ? p.deployment.label : p.statusLabel || '', region: p.region || '', owner: ownerOf(p) })),
          ...unread(list)
        };
      },
      async deploys() {
        const list = (await projects()).filter((p) => p.deployment);
        return {
          rows: list.map((p) => ({ projectId: p.id, project: p.name, stage: p.deployment.stage, started: p.deployment.startedAt || null, updated: p.deployment.updatedAt || null, minutes: p.deployment.tookMs ? Math.max(1, Math.round(p.deployment.tookMs / 60_000)) : null })),
          partial: list.some((p) => p.deployment.unreadable || p.deployment.stale)
        };
      },
      async activity() {
        if (!canViewActivity(cfg, admin)) return { unavailable: 'Activity is for Admins in this Workplane.' };
        const all = await auditLog();
        const seen = admin ? all : memberEntries(all, cfg, session?.email);
        // The log keeps its newest entries only: once it's full, it can't speak for anything older.
        const since = all.length >= 200 ? all.map((e) => e.at || '').filter(Boolean).sort()[0] : '';
        return { ...(since ? { since } : {}), rows: seen.map((e) => ({ change: activityHeadline(e), kind: activityTypes(e)[0] || 'unknown', who: personName(e.actor), at: e.at || null })) };
      },
      async status() {
        const pulse = await statusPulse(session, cfg);
        return { rows: (pulse?.blocks || []).map((b) => ({ ...(b.projectId ? { projectId: b.projectId } : {}), notice: String(b.badge || ''), level: ['red', 'yellow', 'green'].includes(b.tone) ? b.tone : 'info', about: String(b.text || '') })) };
      },
      async outputs() {
        const pins = cfg.pinnedOutputs || {};
        const rows = (await projects()).flatMap((p) =>
          (pins[p.id] || []).map((key) => (p.outputs || []).find((o) => o.key === key)).filter(Boolean).map((o) => ({ projectId: p.id, project: p.name, output: o.key, value: o.sensitive ? 'Hidden' : String(o.value ?? '').slice(0, 300) })));
        return { rows };
      },
      async catalog() {
        const catalog = await teamCatalog(cfg);
        if (catalog?.privateOfferingsError) return { unavailable: "Can't read the team catalog right now." };
        return { rows: (catalog?.privateOfferings || []).map((o) => ({ template: String(o.label || o.name || ''), version: String(o.version || ''), oneClick: o.oneClick === true, updateAvailable: Boolean(o.updateAvailable) })) };
      },
      async timers() {
        const list = await projects();
        return {
          rows: list.filter((p) => p.selfDestruct?.expiresAt && !p.selfDestruct.tornDownAt).map((p) => ({ projectId: p.id, project: p.name, ends: p.selfDestruct.expiresAt, hoursLeft: Math.max(0, Math.round((Date.parse(p.selfDestruct.expiresAt) - now()) / 3_600_000)), owner: ownerOf(p) })),
          ...unread(list)
        };
      },
      async allowance() {
        const a = await allowance(session?.email, cfg);
        const row = (whose, used, limit, left = limit - used) => ({ whose, used, limit, left: Math.max(0, left), percentLeft: limit > 0 ? Math.max(0, Math.min(100, Math.round((left / limit) * 100))) : null });
        const teamLeft = a.team.limit - a.team.used;
        // Without a cap of their own, what a person has left is what the team has left.
        const mine = a.person.cap > 0 ? row('mine', a.person.used, a.person.cap, Math.min(a.person.cap - a.person.used, teamLeft)) : row('mine', a.person.used, a.team.limit, teamLeft);
        return { rows: [mine, row('team', a.team.used, a.team.limit)] };
      }
    };
    return (source) => once(`rows:${source}`, async () => {
      const asOf = new Date(now()).toISOString();
      try {
        return { asOf, rows: [], ...(await read[source]()) };
      } catch (err) {
        // A card that can't be read says so; it never takes the others, or Home, down with it.
        return { asOf, rows: [], unavailable: err?.code === 'projects_unavailable' ? "Can't reach IBM Cloud Projects right now." : "Can't read this right now." };
      }
    });
  };
}
