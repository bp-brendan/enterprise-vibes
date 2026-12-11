// Managed by da-kit v0.1.0. Change it in the da-kit repo and run bin/sync-into.mjs; don't edit here.
/**
 * Minimal in-process async mutex (FIFO). Serializes read-modify-write sequences
 * inside a single Node.js process. Cross-instance safety relies on COS
 * conditional writes where the backend supports them (see storage.js).
 */
export function createMutex() {
  let tail = Promise.resolve();
  return {
    run(fn) {
      const result = tail.then(() => fn());
      // Keep the chain alive even when fn rejects
      tail = result.catch(() => {});
      return result;
    }
  };
}
