// Project owners: who a project belongs to, for the tile ("Started by Maya K."), the details panel's Owner row, the
// self-destruct timer's Extend permission and MCP project data (display name only).
//
// - Started from Workplane: the person who started it (recorded at creation; for older projects, the opaque
//   workplane-owner tag matched to a member).
// - Created in the IBM Cloud console or imported: IBM Cloud Resource Controller's `created_by` IAM ID, matched to a team
//   member, or else to an account user (IBM Cloud user management).
// - Nobody we can name (a service ID, someone who left the account, automation): no owner, and nothing shows.
// - An Admin can change the owner (people picker from team members); the change is audited in Activity.
//
// Owners live in Workplane's store (_meta/project-owners.json). Emails stay on the server: the API and MCP get names.
import { ownerHash } from './ephemeral.js';
import { httpError, logError } from './errors.js';

/** How long "no owner we can name" is remembered before asking again. */
export const UNRESOLVED_TTL_MS = 24 * 60 * 60 * 1000;
/** At most this many Resource Controller lookups a pass, so a big project list never slows the page. */
export const LOOKUPS_PER_PASS = 8;

/** The words before the owner's name: "Started by" (from Workplane), "Created by" (in the console), "Owner" (set). */
export function ownerVerb(source) {
  return source === 'started' ? 'Started by' : source === 'created' ? 'Created by' : 'Owner';
}

/** Initials for an avatar: "Maya K." → "MK". */
export function ownerInitials(name) {
  const parts = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

/** A service ID, trusted profile or anything that isn't a person never becomes an owner. */
export function isPersonIamId(iamId) {
  const id = String(iamId || '').trim();
  return Boolean(id) && !/^(iam-|crn[:-])/i.test(id);
}

export function createProjectOwners({ config, store, iamService, projectsService, now = () => Date.now() }) {
  let usersCache = null;
  /** Account users (names for people outside the team), cached 10 minutes; [] when user management can't be asked. */
  async function accountUsers() {
    if (usersCache && now() - usersCache.at < 10 * 60 * 1000) return usersCache.value;
    const value = await Promise.resolve(iamService.listAccountUsers?.()).catch(() => null);
    usersCache = { at: now(), value: Array.isArray(value) ? value : [] };
    return usersCache.value;
  }
  let teamCache = null;
  /** Team members (cached a minute, so a page load or a permission check doesn't ask IAM again and again). */
  async function members({ fresh = false } = {}) {
    if (!fresh && teamCache && now() - teamCache.at < 60 * 1000) return teamCache.value;
    const team = await Promise.resolve(iamService.listTeam?.()).catch(() => null);
    const value = Array.isArray(team?.members) ? team.members : [];
    if (team) teamCache = { at: now(), value };
    return value;
  }
  const sameEmail = (a, b) => Boolean(a) && String(a).toLowerCase() === String(b || '').toLowerCase();
  const person = (m, source) => ({ source, iamId: String(m.iamId || ''), email: String(m.email || '').toLowerCase(), name: String(m.name || m.email || '').slice(0, 80) });

  /** Find a project's owner: undefined when it couldn't be asked now (try again later), null when nobody. */
  async function lookup(p, team, budget) {
    const tag = p.selfDestruct?.owner;
    if (tag) {
      const m = team.find((x) => x.email && ownerHash(config.sessionSecret, String(x.email).toLowerCase()) === tag);
      if (m) return person(m, 'started');
    }
    if (!projectsService.createdBy || budget.left <= 0) return undefined;
    budget.left -= 1;
    let iamId;
    try {
      iamId = await projectsService.createdBy(p);
    } catch (err) {
      logError(`Project owner lookup for ${p.id}`, err);
      return undefined;
    }
    if (!iamId || !isPersonIamId(iamId)) return null;
    const m = team.find((x) => x.iamId === iamId) || (await accountUsers()).find((u) => u.iamId === iamId);
    return m ? person(m, 'created') : null;
  }

  /** Each project's owner entry (with email; server-only), resolving new projects and caching the result. */
  async function resolveEntries(projects = [], unread = new Set()) {
    const saved = await store.getProjectOwners().catch(() => ({}));
    const list = (projects || []).filter((p) => p?.id && !p.pending);
    if (!list.length) return {};
    const team = await members();
    const budget = { left: LOOKUPS_PER_PASS };
    const updates = {};
    const out = {};
    for (const p of list) {
      let e = saved[p.id];
      const stale = e?.none && now() - Date.parse(e.at || 0) > UNRESOLVED_TTL_MS;
      if (!e || stale) {
        const found = await lookup(p, team, budget);
        if (found === undefined) {
          unread.add(p.id);
          continue;
        }
        e = found ? { ...found, at: new Date(now()).toISOString() } : { none: true, at: new Date(now()).toISOString() };
        updates[p.id] = e;
      }
      if (e && !e.none) out[p.id] = e;
    }
    if (Object.keys(updates).length) await store.updateProjectOwners((cur) => ({ ...cur, ...updates })).catch((err) => logError('Project owners', err));
    // Live names and photos: a member's current name wins over the one remembered; someone who left shows nothing.
    const users = Object.values(out).some((e) => !team.some((m) => m.iamId === e.iamId || sameEmail(m.email, e.email))) ? await accountUsers() : [];
    for (const [id, e] of Object.entries(out)) {
      const m = team.find((x) => (e.iamId && x.iamId === e.iamId) || sameEmail(x.email, e.email));
      const u = m ? null : users.find((x) => (e.iamId && x.iamId === e.iamId) || sameEmail(x.email, e.email));
      if (!m && !u && users.length) delete out[id];
      else out[id] = { ...e, name: String(m?.name || u?.name || e.name), avatarUrl: String(m?.avatarUrl || ''), member: Boolean(m) };
    }
    return out;
  }

  /** What the API, the UI and MCP see: { name, initials, avatarUrl, source, verb, member }. Never the email. */
  function publicOwner(e) {
    if (!e) return null;
    return { name: e.name, initials: ownerInitials(e.name), avatarUrl: e.avatarUrl || '', source: e.source, verb: ownerVerb(e.source), member: e.member !== false };
  }

  /** Projects with `owner` added (or null), for /api/projects and MCP; `ownerUnread` when it couldn't be looked up yet. */
  async function withOwners(projects = []) {
    const unread = new Set();
    const entries = await resolveEntries(projects, unread).catch((err) => (logError('Project owners', err), null));
    return projects.map((p) => ({ ...p, owner: publicOwner(entries?.[p.id]), ...(!entries || unread.has(p.id) ? { ownerUnread: true } : {}) }));
  }

  /** Each project's owner email ({ [projectId]: email }), for permission checks and sandbox limits. Server-only. */
  async function ownerEmails(projects = []) {
    const entries = await resolveEntries(projects).catch(() => ({}));
    return Object.fromEntries(Object.entries(entries).map(([id, e]) => [id, e.email || '']));
  }
  async function ownerEmail(project) {
    if (!project?.id) return '';
    return (await ownerEmails([project]))[project.id] || '';
  }

  /** Remember the person who started a project from Workplane. */
  async function recordStarted(projectId, session) {
    if (!projectId || !session?.email) return;
    const entry = { source: 'started', iamId: String(session.iamId || ''), email: String(session.email).toLowerCase(), name: String(session.name || session.email).slice(0, 80), at: new Date(now()).toISOString() };
    await store.updateProjectOwners((cur) => ({ ...cur, [projectId]: entry })).catch((err) => logError('Project owners', err));
  }

  /** An Admin sets the owner to a team member (by IAM ID or email). Returns { previous, owner } (public views). */
  async function setOwner(project, memberRef, session) {
    const ref = String(memberRef || '').trim();
    if (!ref) throw httpError(400, 'Pick a team member to own this project.');
    const team = await members({ fresh: true });
    const m = team.find((x) => x.iamId === ref || sameEmail(x.email, ref));
    if (!m) throw httpError(400, "That person isn't on the team. Owners are picked from team members.");
    const before = (await resolveEntries([project]).catch(() => ({})))[project.id] || null;
    const entry = { ...person(m, 'assigned'), at: new Date(now()).toISOString(), setBy: String(session?.name || session?.email || 'An Admin').slice(0, 80) };
    await store.updateProjectOwners((cur) => ({ ...cur, [project.id]: entry }));
    return { previous: publicOwner(before), owner: publicOwner({ ...entry, avatarUrl: m.avatarUrl || '', member: true }) };
  }

  return { withOwners, ownerEmail, ownerEmails, recordStarted, setOwner, resolveEntries, publicOwner };
}
