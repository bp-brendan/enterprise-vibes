import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { clientMessage, friendlyFromError, friendlyIbmError, limitMessages, PLATFORM_LIMITS } from '../src/platformLimits.js';
import { errorPayload, MEMBER_UPSTREAM_MESSAGE, upstreamError } from '../src/upstream.js';
import { failureReason } from '../src/services/deployPipeline.js';
import { createEventNotifications } from '../src/eventNotifications.js';
import { allowedGroupsText, memberCapabilities } from '../public/memberCapabilities.js';

const ibm = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const RAW = /errors\[|"code"|\{|trace|txn-/;

/* ---------- The mapping: what happened, why, what to do ---------- */

test('a second Lite instance: says the account already has its free instance and to reuse it', () => {
  const wx = friendlyIbmError({ status: 400, text: JSON.stringify({ errors: [{ message: 'You can only have one instance of a Lite plan per account. pm-20 already exists.' }] }), service: 'IBM Cloud Projects' });
  assert.equal(wx.code, 'lite_one_per_account');
  assert.match(wx.message, /already has its free watsonx\.ai instance/);
  assert.match(wx.message, /Workplane reuses it/);
  assert.match(wx.message, /ask an Admin/);
  const appid = friendlyIbmError({ text: 'Error: App ID: Lite plan limit reached for this account' });
  assert.equal(appid.code, 'lite_one_per_account');
  assert.match(appid.message, /free App ID instance/);
  const cos = friendlyIbmError({ text: 'The account already has a lite instance of cloud-object-storage' });
  assert.match(cos.message, /free Object Storage instance/);
  // Unknown service: still plain words.
  assert.match(friendlyIbmError({ text: 'Only one free instance is allowed per account' }).message, /free this service instance|this service/);
});

test('Event Notifications plan caps name the Lite limits and the way out', () => {
  const f = friendlyIbmError({ status: 400, text: '{"message":"Maximum destination limit reached for this plan"}', service: 'Event Notifications' });
  assert.equal(f.code, 'en_lite_cap');
  assert.match(f.message, /10 topics, 5 destinations, 10 subscriptions and 20 outbound webhooks/);
  assert.match(f.message, /Remove a workplane- destination|Standard plan/);
  // The same words from another service aren't an Event Notifications cap.
  assert.notEqual(friendlyIbmError({ text: 'Maximum destination limit reached', service: 'IBM Cloud Projects' })?.code, 'en_lite_cap');
});

test('watsonx.ai Lite allowance used up by the account', () => {
  const f = friendlyIbmError({ status: 403, text: '{"errors":[{"code":"token_quota_reached","message":"Token quota exceeded for the Lite plan"}]}', service: 'watsonx.ai' });
  assert.equal(f.code, 'watsonx_lite_tokens');
  assert.match(f.message, /300,000 tokens a month/);
  assert.match(f.message, /next month/);
});

test('resource group, rate limit and account quota', () => {
  assert.equal(friendlyIbmError({ text: 'Resource group workplane-x not found' }).code, 'resource_group');
  assert.match(friendlyIbmError({ text: 'resource group not found' }).message, /allowed groups/);
  const rate = friendlyIbmError({ status: 429, text: '', action: 'start this project' });
  assert.equal(rate.code, 'rate_limited');
  assert.match(rate.message, /wait a minute/);
  const quota = friendlyIbmError({ status: 400, text: 'Quota exceeded: maximum number of projects reached', service: 'IBM Cloud Projects' });
  assert.equal(quota.code, 'account_quota');
  assert.match(quota.message, /Remove a project/);
});

test('not a limit: no mapping, so existing messages (auth hints, 404s) stay', () => {
  assert.equal(friendlyIbmError({ status: 400, text: 'The authorization method is not set' }), null);
  assert.equal(friendlyIbmError({ status: 404, text: 'Not found' }), null);
  assert.equal(friendlyIbmError({}), null);
  // Workplane's own errors are never re-mapped.
  assert.equal(friendlyFromError(Object.assign(new Error('Maximum of 25 reached'), { statusCode: 400 })), null);
});

test('messages never echo IBM Cloud\'s raw body', () => {
  for (const text of ['{"errors":[{"message":"only one lite plan instance per account","code":"x"}],"trace":"txn-1"}', '{"message":"quota exceeded","trace":"txn-2"}']) {
    const f = friendlyIbmError({ status: 400, text });
    assert.ok(f);
    assert.doesNotMatch(f.message, RAW);
  }
});

/* ---------- Wired paths ---------- */

test('upstream errors carry the mapping; members and Admins both get the plain message, Admins the IDs too', () => {
  const err = upstreamError('IBM Cloud Projects', ibm(400, { errors: [{ message: 'Quota exceeded for projects' }] }), { bodyText: JSON.stringify({ errors: [{ message: 'Quota exceeded for projects' }] }), statusCode: 400 });
  assert.equal(err.friendly.code, 'account_quota');
  const member = errorPayload(err, { admin: false });
  assert.equal(member.status, 400);
  assert.equal(member.body.limit, 'account_quota');
  assert.notEqual(member.body.error, MEMBER_UPSTREAM_MESSAGE);
  assert.equal(member.body.upstream, undefined);
  const admin = errorPayload(err, { admin: true });
  assert.equal(admin.body.error, member.body.error);
  assert.equal(admin.body.upstream.status, 400);
  assert.equal(clientMessage(err), member.body.error);
  // Not a limit: members still get the quiet message.
  const other = upstreamError('IBM Cloud Projects', ibm(500, ''), {});
  assert.equal(errorPayload(other).body.error, MEMBER_UPSTREAM_MESSAGE);
});

test('one click deploy: a validation failure from a second Lite instance reads as what to do', () => {
  const reason = failureReason({ needs_attention_state: [{ message: 'Error: Only one free instance of a Lite plan is allowed per account (watsonx.ai Runtime)' }] }, 'Validation failed.');
  assert.match(reason, /already has its free watsonx\.ai instance/);
  assert.equal(failureReason({ needs_attention_state: [{ message: 'Some other Terraform error' }] }, 'x'), 'Some other Terraform error');
});

test('Event Notifications: a cap answered by IBM Cloud becomes the plain message (409), not "answered 400"', async () => {
  const en = createEventNotifications({
    config: { region: 'us-south', enInstanceCrn: 'crn:v1:bluemix:public:event-notifications:us-south:a/acct:inst-1::', enSourceId: 'src-1', enManageDestinations: true },
    iamClient: { getAccessToken: async () => 't' },
    fetchImpl: async (url, opts) => (opts.method === 'POST' ? ibm(400, { message: 'Destination limit reached for Lite plan' }) : ibm(200, { destinations: [] }))
  });
  assert.equal(en.enabled, true);
  await assert.rejects(en.createDestination('slack', 'team', 'https://hooks.slack.com/services/x'), (err) => {
    assert.equal(err.statusCode, 409);
    assert.match(err.message, /plan limit/);
    assert.equal(err.friendly.code, 'en_lite_cap');
    return true;
  });
});

test('key caps Workplane checks first use the shared wording', () => {
  assert.match(limitMessages.memberKeys(), /2 personal agent keys/);
  assert.match(limitMessages.teamKeys(), /25 active agent keys/);
  assert.match(limitMessages.memberKeysOff(), /Ask an Admin/);
});

/* ---------- Docs and the members summary ---------- */

test('docs "Limits and guardrails" lists every limit Workplane relies on', async () => {
  const doc = await fs.readFile(new URL('../../docs/team-console.md', import.meta.url), 'utf8');
  assert.match(doc, /## Limits and guardrails/);
  for (const l of PLATFORM_LIMITS) {
    assert.ok(doc.includes(`| ${l.limit} | ${l.setBy} | ${l.does} |`), `docs row for ${l.id}`);
  }
});

test('What members can and can\'t do reflects the current settings', () => {
  const me = { deployResourceGroups: { allowed: ['team-dev', 'team-test'] }, mcpUserTokensEnabled: true, limits: { memberKeys: 2, oauthSigninsPerPerson: 5, mcpActiveKeys: 25 }, aiMonthlyTokensPerPersonDefault: 30000 };
  const config = { ephemeral: { maxActivePerUser: 4 }, aiMonthlyTokensPerPerson: 12000, agents: { writeEnabled: true } };
  const sum = memberCapabilities({ me, config });
  const can = sum.members.can.join(' ');
  assert.match(can, /team-dev and team-test; team-dev by default/);
  assert.match(can, /up to 4 projects on a self-destruct timer/);
  assert.match(can, /12,000 tokens a month/);
  assert.match(can, /up to 2 personal agent keys/);
  assert.match(sum.members.cant.join(' '), /directly in IBM Cloud Projects/);
  assert.match(sum.members.cant.join(' '), /no team resource group input/);
  assert.match(sum.members.cant.join(' '), /someone else started/);
  assert.match(sum.admins.join(' '), /deploy them in IBM Cloud Projects with their own access/);
  assert.match(sum.admins.join(' '), /write keys/);

  const off = memberCapabilities({ me: { mcpUserTokensEnabled: false, resourceGroupName: 'wp-rg' }, config: { aiEnabled: false, ephemeral: { maxActivePerUser: 0 } } });
  assert.doesNotMatch(off.members.can.join(' '), /personal agent key|Use Ask/);
  assert.match(off.members.cant.join(' '), /personal agent keys: an Admin has turned them off/);
  assert.match(off.members.cant.join(' '), /Use Ask: an Admin has turned it off/);
  assert.match(off.members.can.join(' '), /no per-person limit/);
  assert.equal(allowedGroupsText({ resourceGroupName: 'wp-rg' }), 'the wp-rg resource group');
  assert.equal(allowedGroupsText({}), 'Workplane\'s resource group');
});

test('Manage team renders the summary with the shared accordion, collapsed, for everyone', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /peoplePanel\.append\(searchRow, capabilitiesSummary\(\{ open: Boolean\(capability\) \}\)\)/);
  assert.match(app, /ui\.collapsibleSection\(\{\s*title: 'What members can and can’t do'/);
  assert.match(app, /'aria-labelledby': id/);
});
