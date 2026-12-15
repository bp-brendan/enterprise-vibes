import test from 'node:test';
import assert from 'node:assert/strict';
import { pulseOnlyNotices } from '../public/projectNotices.js';
import { variationLabel } from '../src/services/ibmCatalog.js';

test('project panel picks up the pulse-only "May not delete cleanly" notice once', () => {
  const blocks = [
    { id: 'self-destruct-sticky-p1', projectId: 'p1', tone: 'yellow', badge: 'May not delete cleanly', text: 'x' },
    { id: 'self-destruct-sticky-p2', projectId: 'p2', tone: 'yellow', badge: 'May not delete cleanly', text: 'y' },
    { id: 'other', projectId: 'p1', tone: 'red', badge: 'b', text: 'z' }
  ];
  const out = pulseOnlyNotices('p1', blocks, []);
  assert.deepEqual(out.map((n) => n.title), ['May not delete cleanly']);
  assert.equal(pulseOnlyNotices('p1', blocks, [{ id: 'self-destruct-sticky-p1' }]).length, 0);
});

test('variation ids read as labels', () => {
  assert.equal(variationLabel('quickstart'), 'Quickstart');
  assert.equal(variationLabel('fully-configurable'), 'Fully configurable');
});
