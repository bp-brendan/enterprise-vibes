/**
 * Saves several on/off choices that share one stored value (a list), however fast they are made: one save at a time,
 * each with every choice made since the last one, so a quick second click is never dropped or overwritten.
 *
 * `save(choices)` gets a Map of the choices to send and returns a promise; it must build its value from the state as it
 * is then. `get(key)` is a choice still waiting to be sent, or undefined.
 */
export function createChoiceQueue(save) {
  const waiting = new Map();
  let sending = false;
  async function send() {
    sending = true;
    try {
      while (waiting.size) {
        const choices = new Map(waiting);
        waiting.clear();
        await save(choices);
      }
    } finally {
      sending = false;
    }
  }
  return {
    get: (key) => waiting.get(key),
    set(key, value) {
      waiting.set(key, value);
      return sending ? null : send();
    }
  };
}
