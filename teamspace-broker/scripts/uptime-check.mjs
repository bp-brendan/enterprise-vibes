// The outside check (.github/workflows/broker-uptime.yml): is the broker healthy as seen from outside Cloudflare?
// One GitHub issue labelled broker-uptime is the memory between runs. The run fails, and GitHub emails the owner, only
// when a problem starts, gets a new cause, or has lasted another day; in between, the issue is edited silently.
// The repository is public: issues and logs carry fixed texts and status codes only, never an answer's body.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const LABEL = 'broker-uptime';
const REMIND_MS = 24 * 3_600_000;
const TITLE = 'Workplane broker: outside check failing';
const BOT = 'github-actions[bot]';

const TEXT = {
  unreachable: 'The broker gave no usable answer.',
  down: "The broker answers, but can't reach its database.",
  degraded: 'The broker answers, but reports a problem that needs a person.',
  blocked:
    "Cloudflare challenged the check as a bot before it reached the broker. The broker may be fine, but this check can't see it, and IBM's automated calls could be challenged too. See \"Cloudflare challenges the check\" in the runbook.",
  catalog: "The catalog didn't refuse a call without credentials (expected 401).",
};

async function get(url, headers, fetchImpl) {
  try {
    const res = await fetchImpl(url, {
      headers: { 'user-agent': 'workplane-broker-uptime', ...headers },
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    });
    return { code: res.status, challenged: res.headers.get('cf-mitigated') === 'challenge', body: await res.json().catch(() => null) };
  } catch {
    return { code: 0, challenged: false, body: null };
  }
}

// One look at the broker: { kind: 'ok' | a key of TEXT, reasons, seen }. `reasons` are the causes /health publishes.
export async function probe(origin, fetchImpl = fetch) {
  const [h, c] = await Promise.all([
    get(`${origin}/health`, {}, fetchImpl),
    get(`${origin}/v2/catalog`, { 'x-broker-api-version': '2.12' }, fetchImpl),
  ]);
  const status = ['ok', 'degraded', 'down'].includes(h.body?.status) ? h.body.status : 'unknown';
  const seen = `/health HTTP ${h.code} (${status}), /v2/catalog without credentials HTTP ${c.code}`;
  const is = (kind, reasons = []) => ({ kind, reasons, seen });
  if (h.challenged || c.challenged) return is('blocked');
  if (status === 'down') return is('down');
  if (status === 'degraded') {
    const kinds = Array.isArray(h.body.alert_kinds) ? h.body.alert_kinds : [];
    if (h.body.metering_stale) kinds.push('stale');
    return is('degraded', kinds.filter((k) => /^[a-z_]{1,40}$/.test(k)));
  }
  if (h.code !== 200 || status !== 'ok') return is('unreachable');
  return c.code === 401 ? is('ok') : is('catalog');
}

// A deploy or a blip recovers within the tries; a real problem outlasts them.
export async function probeWithRetries(origin, { tries = 5, waitMs = 60_000, fetchImpl = fetch, log = console.log } = {}) {
  for (let i = 1; ; i++) {
    const r = await probe(origin, fetchImpl);
    log(`try ${i}: ${r.kind}: ${r.seen}`);
    if (r.kind === 'ok' || i >= tries) return r;
    await new Promise((done) => setTimeout(done, waitMs));
  }
}

const MARK = /<!-- state (\{[^\n]*\}) -->/;
export function readState(body) {
  try {
    const s = JSON.parse(MARK.exec(body || '')[1]);
    return { causes: s.causes.map(String), alerted: Date.parse(s.alerted) || 0 };
  } catch {
    return { causes: [], alerted: 0 };
  }
}

// What to do, given the result, the open issue (or null) and the time. `email` fails the run.
export function decide(result, issue, now) {
  if (result.kind === 'ok') return { action: issue ? 'close' : 'none', email: false };
  const causes = [result.kind, ...result.reasons];
  if (!issue) return { action: 'open', email: true, causes, alerted: now };
  const before = readState(issue.body);
  const email = causes.some((c) => !before.causes.includes(c)) || now - before.alerted >= REMIND_MS;
  // Keep causes that went away, so one that comes and goes doesn't email each time. A daily reminder starts afresh.
  const known = now - before.alerted >= REMIND_MS ? causes : [...new Set([...before.causes, ...causes])];
  return { action: 'update', email, causes: known, alerted: email ? now : before.alerted };
}

export function issueBody(result, d, now) {
  return [
    TEXT[result.kind],
    '',
    `Last checked ${new Date(now).toISOString()}: ${result.seen}.`,
    '',
    'What to do: [runbook](https://github.com/bp-brendan/enterprise-vibes/blob/main/teamspace-broker/RUNBOOK.md). This issue closes itself when the broker is healthy again.',
    '',
    `<!-- state ${JSON.stringify({ causes: d.causes, alerted: new Date(d.alerted).toISOString() })} -->`,
  ].join('\n');
}

function github(repo, token, fetchImpl) {
  return async (method, path, body) => {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'workplane-broker-uptime' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`GitHub ${method} ${path.split('?')[0]}: HTTP ${res.status}`);
    return res.json();
  };
}

// Returns true when the run should fail.
export async function run({ origin, repo, token, dryRun = false, fetchImpl = fetch, now = Date.now, log = console.log, tries, waitMs }) {
  const result = await probeWithRetries(origin, { tries, waitMs, fetchImpl, log });
  const gh = github(repo, token, fetchImpl);
  let d;
  try {
    const list = await gh('GET', `/issues?state=open&labels=${LABEL}&per_page=100&sort=created&direction=asc`);
    const issue = list.find((i) => !i.pull_request && i.user?.login === BOT) || null;
    d = decide(result, issue, now());
    log(`${d.action}${issue ? ` #${issue.number}` : ''}${d.email ? ', failing this run so GitHub emails the owner' : ''}${dryRun ? ' (dry run)' : ''}`);
    if (dryRun) return false;
    if (d.action === 'open') await gh('POST', '/issues', { title: TITLE, labels: [LABEL], body: issueBody(result, d, now()) });
    if (d.action === 'update') await gh('PATCH', `/issues/${issue.number}`, { title: TITLE, body: issueBody(result, d, now()) });
    if (d.action === 'close') {
      await gh('POST', `/issues/${issue.number}/comments`, { body: `Healthy again at ${new Date(now()).toISOString()}.` });
      await gh('PATCH', `/issues/${issue.number}`, { state: 'closed' });
    }
  } catch (err) {
    log(`issue not updated: ${err.message}`);
    // Without the issue there is no memory. Better one email too many than a problem nobody hears about.
    return !dryRun && result.kind !== 'ok';
  }
  if (d.email) log(`::error title=Workplane broker::${TEXT[result.kind]}`);
  return d.email;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = [];
  const failed = await run({
    origin: process.env.BROKER_ORIGIN || 'https://broker.madewithbestpractice.com',
    repo: process.env.GITHUB_REPOSITORY,
    token: process.env.GH_TOKEN,
    dryRun: process.env.DRY_RUN === 'true',
    log: (m) => {
      console.log(m);
      if (!m.startsWith('::')) lines.push(`- ${m}`);
    },
  });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  process.exitCode = failed ? 1 : 0;
}
