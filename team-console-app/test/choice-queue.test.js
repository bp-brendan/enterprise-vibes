import test from 'node:test';
import assert from 'node:assert/strict';
import { createChoiceQueue } from '../public/choiceQueue.js';

test('choices made while a save runs are sent together next, none lost, and a failed save doesn’t stop them', async () => {
  let stored = new Set();
  const sent = [];
  const gates = [];
  const queue = createChoiceQueue(async (choices) => {
    const next = new Set(stored);
    for (const [k, on] of choices) (on ? next.add(k) : next.delete(k));
    sent.push([...choices.keys()]);
    const ok = await new Promise((resolve) => gates.push(resolve));
    if (ok) stored = next;
  });
  const done = queue.set('a', true);
  queue.set('b', true);
  queue.set('c', true);
  queue.set('b', false);
  assert.deepEqual(sent, [['a']], 'one save at a time');
  assert.equal(queue.get('b'), false, 'the last choice wins while it waits');
  gates.shift()(false);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, [['a'], ['b', 'c']]);
  queue.set('d', true);
  gates.shift()(true);
  await new Promise((r) => setTimeout(r, 0));
  gates.shift()(true);
  await done;
  assert.deepEqual([...stored].sort(), ['c', 'd']);
  assert.equal(queue.get('d'), undefined);
});
