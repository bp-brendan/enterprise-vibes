#!/usr/bin/env node
// Submit one sample usage record (IBM's Instance metric, quantity 1) to IBM's Usage Metering API, for Partner Center's
// "Test estimation and metering" evidence. Dry run by default: prints the record. Add --send to submit it.
//
//   (export IBM_METERING_APIKEY first) node scripts/submit-test-usage.mjs \
//     --service-id <global catalog service ID> --plan <standard plan ID> \
//     --instance <resource instance CRN> [--region us-south] [--at <ms>] [--measure <metric ID>] [--send]
//
// --at is the first moment billed, sent as both start and end (default: now). IBM refuses (400) a time before the
// instance was created, after it was deleted, or more than two days ago.
//
// Zero dependencies (Node.js 22). The API key is read from the environment only and never printed.
import { parseArgs } from 'node:util';
import { MEASURE, SUBMIT_WINDOW_MS } from '../src/config.js';

const { values: a } = parseArgs({
  options: {
    'service-id': { type: 'string', default: process.env.SERVICE_ID },
    plan: { type: 'string', default: process.env.STANDARD_PLAN_ID },
    instance: { type: 'string' },
    region: { type: 'string', default: 'us-south' },
    measure: { type: 'string', default: process.env.METERING_MEASURE || MEASURE },
    quantity: { type: 'string', default: '1' },
    at: { type: 'string' },
    'metering-url': { type: 'string', default: process.env.METERING_URL || 'https://billing.cloud.ibm.com' },
    'iam-url': { type: 'string', default: process.env.IAM_URL || 'https://iam.cloud.ibm.com' },
    send: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const usage = 'Usage: node scripts/submit-test-usage.mjs --service-id <id> --plan <plan id> --instance <instance CRN> [--region us-south] [--at ms] [--measure <metric ID>] [--send]';
if (a.help) {
  console.log(usage);
  process.exit(0);
}
const missing = ['service-id', 'plan', 'instance'].filter((k) => !a[k]);
if (missing.length) {
  console.error(`Missing --${missing.join(', --')}\n${usage}`);
  process.exit(2);
}
if (!a.instance.startsWith('crn:')) console.warn('Warning: --instance is usually the resource instance CRN (crn:v1:...).');

const at = a.at === undefined ? Date.now() : Number(a.at);
const quantity = Number(a.quantity);
if (!Number.isInteger(at) || at <= 0 || !Number.isFinite(quantity) || quantity < 0) {
  console.error('Need --at in epoch milliseconds and a non-negative --quantity.');
  process.exit(2);
}
if (at <= Date.now() - SUBMIT_WINDOW_MS) console.warn('Warning: --at is more than two days ago; IBM will refuse it.');

const records = [{
  resource_instance_id: a.instance,
  plan_id: a.plan,
  region: a.region,
  start: at,
  end: at,
  measured_usage: [{ measure: a.measure, quantity }],
}];
const url = `${a['metering-url'].replace(/\/+$/, '')}/v4/metering/resources/${encodeURIComponent(a['service-id'])}/usage`;

console.log(`POST ${url}`);
console.log(JSON.stringify(records, null, 2));
console.log(`Billed from: ${new Date(at).toISOString()}`);

if (!a.send) {
  console.log('\nDry run: nothing sent. Add --send to submit (needs IBM_METERING_APIKEY).');
  process.exit(0);
}
const apikey = process.env.IBM_METERING_APIKEY; // pragma: allowlist secret
if (!apikey) {
  console.error('IBM_METERING_APIKEY is not set.');
  process.exit(2);
}

const tok = await fetch(`${a['iam-url'].replace(/\/+$/, '')}/identity/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
  body: new URLSearchParams({ grant_type: 'urn:ibm:params:oauth:grant-type:apikey', apikey }), // pragma: allowlist secret
});
if (!tok.ok) {
  console.error(`IAM token request failed: HTTP ${tok.status}`);
  process.exit(1);
}
const { access_token: token } = await tok.json();

const res = await fetch(url, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
  body: JSON.stringify(records),
});
const text = await res.text();
console.log(`\nHTTP ${res.status}`);
console.log(text);
// IBM's 202 only means the payload arrived: each record needs its own 201.
let ok = false;
try {
  const statuses = (JSON.parse(text).resources || []).map((r) => Number(r.status));
  ok = res.status === 202 && statuses.length === records.length && statuses.every((s) => s === 201);
} catch {
  /* no JSON body: not accepted */
}
console.log(ok ? '\nAccepted. Screenshot this output for the Partner Center evidence.' : '\nNot accepted: fix the record and resend (IBM expects 201 per record).');
process.exit(ok ? 0 : 1);
