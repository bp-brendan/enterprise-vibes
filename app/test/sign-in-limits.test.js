import assert from 'node:assert/strict';
import test from 'node:test';

import { SIGN_IN_LIMITS, callerKey, createSignInLimiter } from '../src/signInLimits.js';

const req = (forwarded, remote = '10.0.0.1') => ({ headers: forwarded ? { 'x-forwarded-for': forwarded } : {}, socket: { remoteAddress: remote } });

test('a caller is the whole forwarded chain and the connection: adding to the header never matches someone else', () => {
  assert.equal(callerKey(req('198.51.100.7')), callerKey(req('198.51.100.7')));
  assert.notEqual(callerKey(req('203.0.113.5, 198.51.100.7')), callerKey(req('198.51.100.7')));
  assert.notEqual(callerKey(req('198.51.100.7', '10.0.0.1')), callerKey(req('198.51.100.7', '10.0.0.2')));
  assert.match(callerKey(req('')), /^[A-Za-z0-9_-]{22}$/);
  assert.equal(callerKey({}), callerKey({ headers: {}, socket: {} }));
});

test('per caller and family: 30 a minute, then a wait that says how long, then allowed again', () => {
  const clock = { at: 1_000_000 };
  const limiter = createSignInLimiter({ now: () => clock.at });
  const me = req('198.51.100.7');
  for (let i = 0; i < SIGN_IN_LIMITS.perCaller; i += 1) {
    assert.equal(limiter.take('sign-in', me).ok, true, `try ${i + 1}`);
    clock.at += 1000;
  }
  const refused = limiter.take('sign-in', me);
  assert.deepEqual([refused.ok, refused.scope], [false, 'caller']);
  assert.equal(refused.retryAfterSec, 30); // the first one was 30 s ago
  assert.equal(limiter.take('links', me).ok, true, 'another family has its own allowance');
  for (let i = 1; i < 2 * SIGN_IN_LIMITS.perCaller; i += 1) assert.equal(limiter.take('links', me).ok, true, 'an invite link takes three requests: twice the allowance');
  assert.equal(limiter.take('links', me).ok, false);
  assert.equal(limiter.take('sign-in', req('198.51.100.8')).ok, true, 'another caller is not affected');
  clock.at += 30_000;
  assert.equal(limiter.take('sign-in', me).ok, true);
});

test('overall: a flood from made-up addresses stops at the ceiling, which then clears within a minute', () => {
  const clock = { at: 5_000_000 };
  const limiter = createSignInLimiter({ now: () => clock.at, limits: { perCaller: 3, overall: 10 } });
  for (let i = 0; i < 10; i += 1) assert.equal(limiter.take('links', req(`203.0.113.${i}`)).ok, true);
  const refused = limiter.take('links', req('198.51.100.1'));
  assert.deepEqual([refused.ok, refused.scope, refused.retryAfterSec], [false, 'overall', 60]);
  assert.equal(limiter.take('sign-in', req('198.51.100.1')).ok, true, 'per family');
  // The launch link, the way back in, has no ceiling: a flood of made-up callers never keeps its holder out.
  for (let i = 0; i < 50; i += 1) limiter.take('launch', req(`203.0.113.${i}`));
  assert.equal(limiter.take('launch', req('198.51.100.1')).ok, true);
  assert.equal(limiter.take('launch', req('198.51.100.1'), { ceiling: false }).ok, true);
  assert.equal(limiter.take('launch', req('198.51.100.1')).ok, true);
  assert.equal(limiter.take('launch', req('198.51.100.1')).scope, 'caller', 'but still its per-caller limit');
  clock.at += 60_000;
  assert.equal(limiter.take('links', req('198.51.100.1')).ok, true);
});

test('remembers a bounded number of callers, and refusals use up nothing', () => {
  const clock = { at: 0 };
  const limiter = createSignInLimiter({ now: () => clock.at, limits: { perCaller: 1, overall: 1000, maxCallers: 5 } });
  const first = req('198.51.100.1');
  assert.equal(limiter.take('sign-in', first).ok, true);
  assert.equal(limiter.take('sign-in', first).ok, false);
  for (let i = 0; i < 5; i += 1) limiter.take('sign-in', req(`203.0.113.${i}`));
  assert.equal(limiter.take('sign-in', first).ok, true, 'the oldest caller was forgotten');
  const full = createSignInLimiter({ now: () => clock.at, limits: { perCaller: 2, overall: 3 } });
  full.take('sign-in', req('a'));
  full.take('sign-in', req('a'));
  for (let i = 0; i < 5; i += 1) assert.equal(full.take('sign-in', req('a')).ok, false);
  assert.equal(full.take('sign-in', req('b')).ok, true, 'refused requests did not count toward the ceiling');
});
