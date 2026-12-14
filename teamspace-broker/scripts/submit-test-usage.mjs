#!/usr/bin/env node
// Submit one sample usage record to IBM's Usage Metering API, for Partner Center's "Test estimation and metering"
// evidence. Dry run by default: prints the record and the request. Add --send to submit it.
//
//   (export IBM_METERING_APIKEY first) node scripts/submit-test-usage.mjs \
//     --service-id <global catalog service ID> --plan <standard plan ID> \
//     --instance <resource instance CRN> [--region us-south] [--quantity 1] [--start <ms>] [--end <ms>] [--send]
//
// Zero dependencies (Node.js 22). The API key is read from the environment only and never printed.
import { parseArgs } from 'node:util';

const { values: a } = parseArgs({
  options: {
    'service-id': { type: 'string', default: process.env.SERVICE_ID },
    plan: { type: 'string', default: process.env.STANDARD_PLAN_ID },
    instance: { type: 'string' },
    region: { type: 'string', default: 'us-south' },
    measure: { type: 'string', default: 'INSTANCE_HOURS' },
    quantity: { type: 'string', default: '1' },
    start: { type: 'string' },
    end: { type: 'string' },
    'metering-url': { type: 'string', default: process.env.METERING_URL || 'https://billing.cloud.ibm.com' },
    'iam-url': { type: 'string', default: process.env.IAM_URL || 'https://iam.cloud.ibm.com' },
    send: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const usage = 'Usage: node scripts/submit-test-usage.mjs --service-id <id> --plan <plan id> --instance <instance CRN> [--region us-south] [--quantity 1] [--start ms --end ms] [--send]';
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

// Default window: the last completed clock hour, the same window the broker's hourly job uses.
const H = 3_600_000;
const end = Number(a.end) || Math.floor(Date.now() / H) * H;
const start = Number(a.start) || end - H;
const quantity = Number(a.quantity);
if (!(end > start) || !Number.isFinite(quantity) || quantity < 0) {
  console.error('Need end > start and a non-negative --quantity.');
  process.exit(2);
}

const records = [{
  resource_instance_id: a.instance,
  plan_id: a.plan,
  region: a.region,
  start,
  end,
  measured_usage: [{ measure: a.measure, quantity }],
}];
const url = `${a['metering-url'].replace(/\/+$/, '')}/v4/metering/resources/${encodeURIComponent(a['service-id'])}/usage`;

console.log(`POST ${url}`);
console.log(JSON.stringify(records, null, 2));
console.log(`Window: ${new Date(start).toISOString()} to ${new Date(end).toISOString()}`);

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
let ok = res.status === 202 || res.status === 201 || res.status === 200;
try {
  const statuses = (JSON.parse(text).resources || []).map((r) => Number(r.status));
  if (statuses.length) ok = ok && statuses.every((s) => s === 201 || s === 202);
} catch {
  /* non-JSON body: rely on the HTTP status */
}
console.log(ok ? '\nAccepted. Screenshot this output for the Partner Center evidence.' : '\nNot accepted: fix the record and resend (IBM expects 201 per record).');
process.exit(ok ? 0 : 1);
