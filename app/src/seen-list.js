/**
 * One-time ids, remembered until they expire. Bounded: when it's full the oldest goes, in constant time, so a flood of
 * them costs neither memory nor anyone else's request. What must hold across instances or restarts is in storage.
 */
export function createSeenList({ max = 10_000, now = () => Date.now() } = {}) {
  const ids = new Map(); // id -> expiry, oldest first (every id of a list lives equally long)
  return {
    has: (id) => ids.has(id),
    add(id, expiresAt) {
      ids.set(id, expiresAt);
      for (const [oldest, exp] of ids) {
        if (exp > now() && ids.size <= max) break;
        ids.delete(oldest);
      }
    },
    get size() {
      return ids.size;
    }
  };
}
