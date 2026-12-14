// IAM outage grace: when IBM Cloud IAM can't answer a membership check (5xx, timeout, no connection), a signed-in
// person keeps the role last verified for them for up to 15 minutes instead of being signed out. Explicit answers
// (removed from the access groups, a 403 from IAM) still apply at once, and a cached role never raises a session's role.
import { asOutage } from './outage.js';
import { logError } from './errors.js';

export const IAM_GRACE_MS = 15 * 60 * 1000;
const PERSIST_EVERY_MS = 60 * 1000;
const RANK = { none: 0, user: 1, admin: 2 };

/** True when a failed membership check means IAM is unavailable, not that it said no. */
export function isIamOutage(err) {
  if (!err) return false;
  if (asOutage(err)) return true;
  const status = err.upstream?.status;
  return err.code === 'iam_unavailable' && Number.isInteger(status) && (status === 0 || status >= 500);
}

/** The lower of two roles: a cached role can lower a session's role but never raise it. */
export function lowerRole(a, b) {
  return ['none', 'user', 'admin'][Math.min(RANK[a] ?? 0, RANK[b] ?? 0)];
}

export function graceMessage(verifiedAt) {
  const t = new Date(verifiedAt).toISOString().slice(11, 16);
  return `IAM unavailable — using your role from ${t} UTC`;
}

/** In-memory cache of verified roles keyed by IAM id, mirrored to the store (best effort) so a restart keeps it. */
export function createRoleGrace({ store = null, now = () => Date.now(), ttlMs = IAM_GRACE_MS } = {}) {
  const byId = new Map();
  // People denied since start: a stored entry loaded later must not bring their role back.
  const denied = new Set();
  let loaded = null;
  let persistedAt = 0;

  const norm = (email) => String(email || '').trim().toLowerCase();

  function load() {
    if (!loaded) {
      loaded = (store?.getVerifiedRoles ? store.getVerifiedRoles() : Promise.resolve([]))
        .then((entries) => {
          for (const e of entries) {
            if (denied.has(e.iamId) || denied.has(norm(e.email))) continue;
            const cur = byId.get(e.iamId);
            if (!cur || cur.verifiedAt < e.verifiedAt) byId.set(e.iamId, { iamId: e.iamId, email: norm(e.email), role: e.role === 'admin' ? 'admin' : 'user', verifiedAt: e.verifiedAt });
          }
        })
        .catch(() => {
          loaded = null;
        });
    }
    return loaded || Promise.resolve();
  }

  function persist(force = false) {
    if (!store?.saveVerifiedRoles) return;
    if (!force && now() - persistedAt < PERSIST_EVERY_MS) return;
    persistedAt = now();
    const cutoff = now() - ttlMs;
    const entries = [...byId.values()].filter((e) => e.verifiedAt >= cutoff);
    Promise.resolve(store.saveVerifiedRoles(entries)).catch((err) => logError('Saving verified roles', err));
  }

  function findByEmail(email) {
    const e = norm(email);
    let best = null;
    for (const v of byId.values()) if (v.email === e && (!best || v.verifiedAt > best.verifiedAt)) best = v;
    return best;
  }

  return {
    /** Record a successful check. Persists when the role changed, else at most once a minute. */
    remember({ iamId, email, role }) {
      if (role !== 'admin' && role !== 'user') return;
      const id = String(iamId || `email:${norm(email)}`);
      const prev = byId.get(id);
      denied.delete(id);
      denied.delete(norm(email));
      byId.set(id, { iamId: id, email: norm(email), role, verifiedAt: now() });
      persist(!prev || prev.role !== role);
    },
    /** Drop a person after an explicit denial, so a later outage can't bring their old role back. */
    forget({ iamId, email }) {
      let changed = false;
      if (iamId) denied.add(String(iamId));
      if (norm(email)) denied.add(norm(email));
      if (iamId && byId.delete(String(iamId))) changed = true;
      const e = norm(email);
      if (e) for (const [k, v] of byId) if (v.email === e) changed = byId.delete(k) || changed;
      if (changed) persist(true);
    },
    /** The last verified role within the grace window, or null. */
    async lookup({ iamId, email }) {
      await load();
      const hit = (iamId && byId.get(String(iamId))) || findByEmail(email);
      if (!hit || now() - hit.verifiedAt > ttlMs) return null;
      return { ...hit };
    }
  };
}
