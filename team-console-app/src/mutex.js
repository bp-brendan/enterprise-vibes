/**
 * Minimal in-process async mutex (FIFO). Serializes read-modify-write sequences
 * inside a single Node.js process. Cross-instance safety relies on COS
 * conditional writes where the backend supports them.
 */
export function createMutex() {
  let tail = Promise.resolve();
  return {
    run(fn) {
      const result = tail.then(() => fn());
      tail = result.catch(() => {});
      return result;
    }
  };
}
