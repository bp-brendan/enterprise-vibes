import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAKE_GITHUB_TOKEN,
  PROD_ENV,
  TEST_SESSION_SECRET,
  TEST_WEBHOOK_SECRET,
  fakeGithub,
  fakeIamService,
  loadRepoFixture,
  repoEnv,
  signWebhook,
  startServer
} from './helpers.js';
import { DEMO_WEBHOOK_SECRET } from '../src/repo/sync.js';

const ADMIN = 'admin@corp.example';

async function startRepoServer({ files, env = {}, gh = {}, overrides = {} } = {}) {
  const github = fakeGithub({ files: files ?? (await loadRepoFixture('valid')), ...gh });
  const srv = await startServer(repoEnv(env), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0, ...overrides });
  const cookie = srv.cookieFor(ADMIN, 'admin');
  const call = async (pathname, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, {
      method,
      headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data, text };
  };
  return { srv, github, call };
}

async function sendWebhook(srv, event, payload, signature) {
  const body = JSON.stringify(payload);
  return fetch(`${srv.baseUrl}/hooks/github`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-Hub-Signature-256': signature ?? signWebhook(body) },
    body
  });
}

/** The fixture's console.json with some fields changed, as the text a person would push. */
async function consoleJsonWith(patch) {
  const fixture = await loadRepoFixture('valid');
  return `${JSON.stringify({ ...JSON.parse(fixture['workplane/console.json']), ...patch }, null, 2)}\n`;
}

const pushPayload = (ref = 'refs/heads/main') => ({ ref, repository: { full_name: 'acme/workplane-config' }, pusher: { name: 'octo-admin' } });

test('import applies a valid repo folder all at once and records the commit', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    const result = await srv.repoSync.importNow({ reason: 'test' });
    assert.equal(result.ok, true);
    assert.equal(result.commitSha, github.head());

    const cfg = (await call('/api/config')).data;
    assert.equal(cfg.title, 'Platform Team');
    assert.equal(cfg.brandIcon, 'shield');
    assert.equal(cfg.assistantName, 'Platform Helper');
    assert.equal(cfg.aiMonthlyTokensPerPerson, 20000);
    assert.deepEqual(cfg.apps.map((a) => [a.id, a.visibility]), [['ibm-cloud', 'included'], ['github', 'available']]);
    assert.deepEqual(cfg.projectRepos, { 'prod-internal-radio': 'acme/radio-app' });

    const notes = (await call('/api/notes')).data;
    assert.equal(notes.title, 'Sprint 42 notes');
    assert.match(notes.markdown, /Release train/);

    const skills = (await call('/api/skills')).data.skills;
    assert.deepEqual(skills.map((s) => [s.name, s.enabled]), [['release-checklist', true]], 'the repo replaces the default skills');

    const repo = (await call('/api/repo')).data;
    assert.equal(repo.connected, true);
    assert.equal(repo.lastApplied.commitSha, github.head());
    assert.equal(repo.lastApplied.author, 'octo-admin');
    assert.equal(repo.lastError, null);
    assert.ok(repo.audit.some((e) => e.action === 'apply' && e.commitSha === github.head()));
    assert.deepEqual(repo.catalog.offerings.map((o) => o.name), ['radio-app']);

    for (const r of github.requests) assert.ok(r.url.startsWith('https://api.github.com/'), `unexpected host in ${r.url}`);
  } finally {
    await srv.close();
  }
});

test('an invalid repo folder applies nothing, keeps the last good config and shows the errors', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    const good = github.head();
    const invalid = await loadRepoFixture('invalid');
    github.pushFiles({ ...invalid, 'workplane/notes.md': '# Changed\n\nThis must not be applied.\n' }, { message: 'Break things' });

    const result = await srv.repoSync.importNow();
    assert.equal(result.ok, false);
    const paths = result.errors.map((e) => `${e.file}${e.path}`);
    assert.ok(paths.includes('console.json/apps/0/url'), paths.join(', '));
    assert.ok(paths.includes('console.json/unknownField'));

    assert.equal((await call('/api/config')).data.title, 'Platform Team');
    assert.equal((await call('/api/notes')).data.title, 'Sprint 42 notes');

    const repo = (await call('/api/repo')).data;
    assert.equal(repo.lastApplied.commitSha, good);
    assert.equal(repo.lastError.kind, 'invalid');
    assert.ok(repo.lastError.errors.length >= 2);
    assert.ok(repo.audit.some((e) => e.action === 'apply-failed'));

    const status = (await call('/api/status')).data;
    const block = status.blocks.find((b) => b.id === 'repo-config');
    assert.ok(block, 'Status pulse shows the repo problem');
    assert.equal(block.tone, 'yellow');
  } finally {
    await srv.close();
  }
});

test('the webhook checks the HMAC signature in constant time and imports pushes to the branch', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    github.pushFiles({ 'workplane/console.json': await consoleJsonWith({ title: 'From GitHub' }) }, { message: 'Rename on GitHub' });

    const bad = await sendWebhook(srv, 'push', pushPayload(), signWebhook('{}', 'wrong-secret'));
    assert.equal(bad.status, 401);
    const missing = await sendWebhook(srv, 'push', pushPayload(), '');
    assert.equal(missing.status, 401);
    assert.equal((await call('/api/config')).data.title, 'Platform Team');

    const otherBranch = await sendWebhook(srv, 'push', pushPayload('refs/heads/feature'));
    assert.equal(otherBranch.status, 200);
    assert.equal((await otherBranch.json()).ignored, 'different branch');

    const good = await sendWebhook(srv, 'push', pushPayload());
    assert.equal(good.status, 202);
    await srv.repoSync.whenIdle();
    assert.equal((await call('/api/config')).data.title, 'From GitHub');

    const ping = await sendWebhook(srv, 'ping', { zen: 'hi' });
    assert.equal(ping.status, 200);
  } finally {
    await srv.close();
  }
});

test('without a webhook secret the hook is refused outside demo mode, and demo mode accepts the test secret', async () => {
  const { srv } = await startRepoServer({ env: { REPO_WEBHOOK_SECRET: '' } });
  try {
    const res = await sendWebhook(srv, 'ping', {}, signWebhook('{}', 'anything'));
    assert.equal(res.status, 503);
  } finally {
    await srv.close();
  }

  const demo = await startServer({ DEMO_MODE: 'true' });
  try {
    const body = JSON.stringify({ zen: 'demo' });
    const res = await fetch(`${demo.baseUrl}/hooks/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'ping', 'X-Hub-Signature-256': signWebhook(body, DEMO_WEBHOOK_SECRET) },
      body
    });
    assert.equal(res.status, 200);
  } finally {
    await demo.close();
  }
});

test('a team catalog add opens a PR in the default mode, keeps the catalog until merge, then applies it', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    const before = github.head();
    const asUser = await fetch(`${srv.baseUrl}/api/catalog/team-das`, {
      method: 'POST',
      headers: { Cookie: srv.cookieFor('user@corp.example', 'user'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'da-vpc', name: 'deploy-arch-vpc', label: 'VPC' })
    });
    assert.equal(asUser.status, 403, 'adding to the team catalog is Admin-only');
    const res = await call('/api/catalog/team-das', { method: 'POST', body: { id: 'da-vpc', name: 'deploy-arch-vpc', label: 'VPC' } });
    assert.equal(res.status, 201);
    assert.equal(res.data.pendingReview.number, 1);
    assert.equal(github.head(), before, 'nothing was committed to main');
    assert.deepEqual((await call('/api/config')).data.teamCatalogDAs || [], [], 'the console keeps the catalog until the PR merges');

    const pr = github.pulls[0];
    assert.equal(pr.title, 'Workplane: add VPC to the team catalog (by admin)');
    assert.match(pr.body, /\*\*admin\*\* made this change in Workplane: add VPC to the team catalog\./);
    const changed = [...github.filesAt(github.branches.get(pr.head))].filter(([p, c]) => github.headFiles().get(p) !== c).map(([p]) => p);
    assert.deepEqual(changed, ['workplane/catalog.json']);
    assert.deepEqual((await call('/api/repo')).data.pendingPrs.map((p) => [p.number, p.sections]), [[1, ['catalog']]]);

    github.merge(1);
    assert.equal((await sendWebhook(srv, 'push', pushPayload())).status, 202);
    await srv.repoSync.whenIdle();
    assert.deepEqual((await call('/api/config')).data.teamCatalogDAs.map((d) => d.id), ['da-vpc']);
    assert.deepEqual((await call('/api/repo')).data.pendingPrs, []);
    assert.ok((await call('/api/repo')).data.audit.some((e) => e.action === 'export-pr' && e.pr === 1));
  } finally {
    await srv.close();
  }
});

test('a team skill content edit opens a PR in the default mode', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    const before = github.head();
    const content = '---\nname: release-checklist\ndescription: Updated checklist\n---\n\nNew steps.\n';
    const res = await call('/api/skills/release-checklist', { method: 'PUT', body: { content } });
    assert.equal(res.status, 200);
    assert.equal(res.data.pendingReview.number, 1);
    assert.equal(github.head(), before);
    assert.deepEqual(github.pulls[0].title, 'Workplane: update the release-checklist skill (by admin)');
    assert.doesNotMatch((await call('/api/skills/release-checklist')).data.content, /New steps/, 'the console keeps the skill until merge');
  } finally {
    await srv.close();
  }
});

test('app visibility and shortcut edits save at once and commit straight to the branch in the default mode', async () => {
  const { srv, github, call } = await startRepoServer({ overrides: { repoSyncDelayMs: 60_000 } });
  try {
    await srv.repoSync.importNow();
    // Someone renames the team on GitHub; the console hasn't imported it yet.
    github.pushFiles({ 'workplane/console.json': await consoleJsonWith({ title: 'Renamed on GitHub' }) }, { message: 'Rename' });
    const apps = (await call('/api/config')).data.apps.map((a) => (a.id === 'github' ? { ...a, visibility: 'included' } : a));
    const res = await call('/api/config', { method: 'PUT', body: { apps } });
    assert.equal(res.status, 200);
    assert.equal(res.data.repoSyncing, true);
    assert.equal(res.data.pendingReview, undefined);
    assert.equal(res.data.apps.find((a) => a.id === 'github').visibility, 'included', 'the console saves at once');

    const shortcuts = [...res.data.shortcuts, { id: 'wiki', label: 'Wiki', url: 'https://example.com/wiki', adminOnly: false }];
    const res2 = await call('/api/config', { method: 'PUT', body: { shortcuts } });
    assert.equal(res2.data.repoSyncing, true);
    // The debounce is long here so both edits always share one commit; flush it rather than wait.
    srv.repoSync.flushBackgroundSync();
    await srv.repoSync.whenIdle();

    assert.equal(github.pulls.length, 0, 'no pull request');
    assert.equal(github.commit(github.head()).message, 'Workplane: sync apps and shortcuts (by admin)');
    const json = JSON.parse(github.headFiles().get('workplane/console.json'));
    assert.equal(json.apps.find((a) => a.id === 'github').visibility, 'included');
    assert.ok(json.shortcuts.some((s) => s.id === 'wiki'));
    assert.equal(json.title, 'Renamed on GitHub', 'unrelated repo edits are kept');

    // The import of both commits takes the untouched title and keeps the console's apps and shortcuts.
    await sendWebhook(srv, 'push', pushPayload());
    await srv.repoSync.whenIdle();
    const cfg = (await call('/api/config')).data;
    assert.equal(cfg.title, 'Renamed on GitHub');
    assert.equal(cfg.apps.find((a) => a.id === 'github').visibility, 'included');
  } finally {
    await srv.close();
  }
});

test('an import keeps a locally changed field and updates untouched fields from the repo', async () => {
  const { srv, github, call } = await startRepoServer({ overrides: { repoSyncDelayMs: 60_000 } });
  try {
    await srv.repoSync.importNow();
    // The local edit is still waiting for its background commit when a push arrives.
    assert.equal((await call('/api/config', { method: 'PUT', body: { title: 'Local title' } })).data.repoSyncing, true);
    github.pushFiles({ 'workplane/console.json': await consoleJsonWith({ title: 'Repo title', aiMonthlyTokensPerPerson: 12345 }) });
    await srv.repoSync.importNow();
    let cfg = (await call('/api/config')).data;
    assert.equal(cfg.title, 'Local title', 'the console wins for a field changed since the last sync');
    assert.equal(cfg.aiMonthlyTokensPerPerson, 12345, 'an untouched field follows the repo');

  } finally {
    await srv.close();
  }
});

test('a team can require pull requests for app edits with governance.prRequiredFor', async () => {
  const fixture = await loadRepoFixture('valid');
  const json = JSON.parse(fixture['workplane/console.json']);
  const files = { ...fixture, 'workplane/console.json': `${JSON.stringify({ ...json, governance: { prRequiredFor: ['apps'] } }, null, 2)}\n` };
  const { srv, github, call } = await startRepoServer({ files });
  try {
    await srv.repoSync.importNow();
    const repo = (await call('/api/repo')).data;
    assert.deepEqual(repo.governance, { prRequiredFor: ['apps'], source: 'console.json' });

    const apps = (await call('/api/config')).data.apps.map((a) => (a.id === 'github' ? { ...a, visibility: 'excluded' } : a));
    const res = await call('/api/config', { method: 'PUT', body: { apps } });
    assert.equal(res.data.pendingReview.number, 1);
    assert.equal(res.data.apps.find((a) => a.id === 'github').visibility, 'available', 'the console waits for the merge');
    const prJson = JSON.parse(github.filesAt(github.branches.get(github.pulls[0].head)).get('workplane/console.json'));
    assert.deepEqual(prJson.governance, { prRequiredFor: ['apps'] }, 'the PR keeps the governance section');

    // Only apps are governed here: a catalog add commits directly.
    const cat = await call('/api/catalog/team-das', { method: 'POST', body: { id: 'da-vpc', name: 'deploy-arch-vpc', label: 'VPC' } });
    assert.equal(cat.data.repoCommit, github.head());
    assert.equal(github.pulls.length, 1);
  } finally {
    await srv.close();
  }
});

test('governedChange opens a PR for project-config changes in the default mode', async () => {
  const { srv, github } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    let applied = false;
    const out = await srv.repoSync.governedChange({
      kind: 'project-config',
      what: 'deploy prod-internal-radio',
      actor: { name: 'admin' },
      changes: [{ path: 'projects/prod-internal-radio.json', content: '{ "inputs": {} }\n' }],
      apply: async () => (applied = true)
    });
    assert.equal(out.mode, 'pull-request');
    assert.deepEqual(out.pendingReview.sections, ['project-config']);
    assert.equal(applied, false);
    assert.ok(github.filesAt(github.branches.get(github.pulls[0].head)).has('workplane/projects/prod-internal-radio.json'));
    await assert.rejects(srv.repoSync.governedChange({ kind: 'nope' }), /Unknown change kind/);
  } finally {
    await srv.close();
  }
});

test('Team notes and pin edits save at once and commit straight to the branch in the default mode', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    const res = await call('/api/notes', { method: 'PUT', body: { title: 'Sprint 43 notes', markdown: '- New sprint' } });
    assert.equal(res.status, 200);
    assert.equal(res.data.title, 'Sprint 43 notes', 'the console saves the notes at once');
    assert.equal(res.data.pendingReview, undefined);
    await srv.repoSync.whenIdle();

    assert.equal(github.pulls.length, 0, 'no pull request');
    assert.equal(github.commit(github.head()).message, 'Workplane: sync team notes (by admin)');
    assert.equal(github.headFiles().get('workplane/notes.md'), '# Sprint 43 notes\n\n- New sprint\n');

    const pin = await call('/api/config/pinned-outputs', { method: 'PUT', body: { projectId: 'proj-radio', outputKey: 'health_url', pinned: true } });
    assert.equal(pin.status, 200);
    assert.deepEqual(pin.data.pinnedOutputs['proj-radio'], ['health_url', 'app_url']);
    assert.equal(pin.data.pendingReview, undefined);
    await srv.repoSync.whenIdle();
    assert.equal(github.pulls.length, 0);
    assert.deepEqual(JSON.parse(github.headFiles().get('workplane/console.json')).pinnedOutputs, { 'proj-radio': ['health_url', 'app_url'] });

    const repo = (await call('/api/repo')).data;
    assert.equal(repo.lastBackgroundSync.ok, true);
    assert.equal(repo.lastBackgroundSync.commitSha, github.head());
    assert.equal(repo.lastApplied.commitSha, github.head(), 'our own commit needs no re-import');
    assert.equal(repo.audit.filter((e) => e.action === 'background-sync').length, 2);

    // The webhook for our own commit changes nothing in the console.
    await sendWebhook(srv, 'push', pushPayload());
    await srv.repoSync.whenIdle();
    assert.equal((await call('/api/notes')).data.title, 'Sprint 43 notes');
  } finally {
    await srv.close();
  }
});

test('a burst of quick edits becomes one background commit, credited to the latest editor', async () => {
  const { srv, github, call } = await startRepoServer({ overrides: { repoSyncDelayMs: 60_000 } });
  try {
    await srv.repoSync.importNow();
    const before = github.head();
    const userCookie = srv.cookieFor('user@corp.example', 'user');
    await call('/api/notes', { method: 'PUT', body: { markdown: 'one' } });
    await call('/api/config/pinned-outputs', { method: 'PUT', body: { projectId: 'proj-radio', outputKey: 'health_url' } });
    const last = await fetch(`${srv.baseUrl}/api/notes`, {
      method: 'PUT',
      headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: 'three' })
    });
    assert.equal(last.status, 200);
    assert.equal(github.head(), before, 'nothing is committed before the debounce');
    srv.repoSync.flushBackgroundSync();
    await srv.repoSync.whenIdle();

    const head = github.commit(github.head());
    assert.equal(head.parents[0], before, 'exactly one commit');
    assert.equal(head.message, 'Workplane: sync team notes and pins (by user)');
    assert.match(github.headFiles().get('workplane/notes.md'), /\nthree\n$/);
    assert.deepEqual(JSON.parse(github.headFiles().get('workplane/console.json')).pinnedOutputs['proj-radio'], ['health_url', 'app_url']);
  } finally {
    await srv.close();
  }
});

test('a background sync that loses a race for the branch reads it again once and still commits', async () => {
  const fixture = await loadRepoFixture('valid');
  const github = fakeGithub({ files: fixture });
  let raced = false;
  const racingFetch = async (url, init = {}) => {
    if (!raced && String(init.method).toUpperCase() === 'PATCH' && String(url).includes('/git/refs/heads/main')) {
      raced = true;
      github.pushFiles({ 'workplane/skills/extra/SKILL.md': '---\nname: extra\ndescription: Pushed meanwhile\n---\n\nExtra.\n' }, { message: 'Meanwhile' });
    }
    return github.fetch(url, init);
  };
  const srv = await startServer(repoEnv(), { iamService: fakeIamService(), githubFetch: racingFetch, repoSyncDelayMs: 0 });
  try {
    await srv.repoSync.importNow();
    await srv.store.saveNotes({ title: 'Raced', markdown: 'still lands' }, 'admin');
    srv.repoSync.scheduleBackgroundSync({ actor: { name: 'admin' } });
    await srv.repoSync.whenIdle();
    assert.equal(raced, true);
    const head = github.commit(github.head());
    assert.equal(head.message, 'Workplane: sync team notes (by admin)');
    assert.equal(github.commit(head.parents[0]).message, 'Meanwhile');
    assert.ok(github.headFiles().has('workplane/skills/extra/SKILL.md'), 'the other push is kept');
    assert.match(github.headFiles().get('workplane/notes.md'), /still lands/);
  } finally {
    await srv.close();
  }
});

test('the background commit to console.json changes only pinnedOutputs', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    // Someone edits console.json on GitHub, and the console hasn't imported it yet.
    github.pushFiles({ 'workplane/console.json': await consoleJsonWith({ title: 'Renamed on GitHub', aiMonthlyTokensPerPerson: 12345 }) });
    const before = JSON.parse(github.headFiles().get('workplane/console.json'));
    await call('/api/config/pinned-outputs', { method: 'PUT', body: { projectId: 'proj-radio', outputKey: 'app_url', pinned: false } });
    await srv.repoSync.whenIdle();

    const text = github.headFiles().get('workplane/console.json');
    const after = JSON.parse(text);
    assert.deepEqual(after.pinnedOutputs, { 'proj-radio': [] });
    const { pinnedOutputs: _a, ...restAfter } = after;
    const { pinnedOutputs: _b, ...restBefore } = before;
    assert.deepEqual(restAfter, restBefore, 'everything but pinnedOutputs is kept exactly as in the repo');
    assert.equal(text, `${JSON.stringify(after, null, 2)}\n`);
    assert.equal(after.title, 'Renamed on GitHub');
  } finally {
    await srv.close();
  }
});

test('an import keeps non-empty console notes and pins, and fills empty ones from the repo', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    await srv.store.saveNotes({ title: 'Console notes', markdown: 'Ours' }, 'admin');
    await srv.store.updatePinnedOutputs('proj-other', 'url', true);
    github.pushFiles({
      'workplane/notes.md': '# Repo notes\n\nTheirs\n',
      'workplane/console.json': await consoleJsonWith({ title: 'Repo title', pinnedOutputs: { 'proj-repo': ['x'] } })
    });
    await srv.repoSync.importNow();
    assert.equal((await call('/api/config')).data.title, 'Repo title', 'the rest of console.json still applies');
    assert.equal((await call('/api/notes')).data.markdown, 'Ours');
    assert.deepEqual((await call('/api/config')).data.pinnedOutputs, { 'proj-radio': ['app_url'], 'proj-other': ['url'] });

    // A console with no notes or pins (a redeploy or restore) takes the repo's.
    await srv.store.saveNotes({ title: 'Team notes', markdown: '' }, 'admin');
    await srv.store.updateConfig({ pinnedOutputs: {} });
    await srv.repoSync.importNow({ force: true });
    const notes = (await call('/api/notes')).data;
    assert.equal(notes.title, 'Repo notes');
    assert.equal(notes.markdown, 'Theirs');
    assert.deepEqual((await call('/api/config')).data.pinnedOutputs, { 'proj-repo': ['x'] });
  } finally {
    await srv.close();
  }
});

test('read-only mode and a folder awaiting its first export save notes and pins locally with no commit', async () => {
  const { srv, github, call } = await startRepoServer({ files: { 'README.md': '# Some repo\n' } });
  try {
    assert.equal((await srv.repoSync.importNow()).empty, true);
    const before = github.head();
    assert.equal((await call('/api/notes', { method: 'PUT', body: { markdown: 'Local only' } })).status, 200);
    assert.equal((await call('/api/config/pinned-outputs', { method: 'PUT', body: { projectId: 'p', outputKey: 'k' } })).status, 200);
    await srv.repoSync.whenIdle();
    assert.equal(github.head(), before);
    assert.equal(github.pulls.length, 0);
    assert.match((await call('/api/repo')).data.lastBackgroundSync.skipped, /first export/);
  } finally {
    await srv.close();
  }
});

test('direct mode commits a catalog edit to the branch and applies it at once', async () => {
  const { srv, github, call } = await startRepoServer({ env: { REPO_SYNC_MODE: 'direct' } });
  try {
    await srv.repoSync.importNow();
    assert.deepEqual((await call('/api/repo')).data.governance, { prRequiredFor: [], source: 'mode' });
    const res = await call('/api/catalog/team-das', { method: 'POST', body: { id: 'da-vpc', name: 'deploy-arch-vpc', label: 'VPC' } });
    assert.equal(res.status, 201);
    assert.equal(res.data.repoCommit, github.head());
    assert.equal(github.commit(github.head()).message, 'Workplane: add VPC to the team catalog (by admin)');
    assert.deepEqual(JSON.parse(github.headFiles().get('workplane/catalog.json')).ibmArchitectures.map((d) => d.id), ['da-vpc']);
    assert.deepEqual((await call('/api/config')).data.teamCatalogDAs.map((d) => d.id), ['da-vpc']);
    assert.equal(github.pulls.length, 0);

    // A skill switch is an everyday edit: it saves at once and syncs in the background.
    const skill = await call('/api/skills/release-checklist/enabled', { method: 'PUT', body: { enabled: false } });
    assert.equal(skill.data.enabled, false);
    assert.equal(skill.data.repoSyncing, true);
    await srv.repoSync.whenIdle();
    assert.match(github.headFiles().get('workplane/skills/release-checklist/SKILL.md'), /enabled: false/);
    assert.equal(github.commit(github.head()).message, 'Workplane: sync skill switches (by admin)');

    // The webhook for our own commit is a no-op.
    await sendWebhook(srv, 'push', pushPayload());
    await srv.repoSync.whenIdle();
    const repo = (await call('/api/repo')).data;
    assert.equal(repo.lastApplied.commitSha, github.head());
    assert.ok(repo.audit.some((e) => e.action === 'export'));
    assert.equal((await call('/api/skills')).data.skills.find((s) => s.name === 'release-checklist').enabled, false);
  } finally {
    await srv.close();
  }
});

test('read-only mode, or no token, locks repo-managed sections in the console', async () => {
  for (const env of [{ REPO_SYNC_MODE: 'read-only' }, { GITHUB_TOKEN: '' }]) {
    const { srv, github, call } = await startRepoServer({ env });
    try {
      await srv.repoSync.importNow();
      const before = github.head();
      for (const [pathname, method, body] of [
        ['/api/config', 'PUT', { title: 'x' }],
        ['/api/skills/release-checklist', 'PUT', { content: '---\nname: release-checklist\ndescription: x\n---\n\nBody' }],
        ['/api/skills/release-checklist', 'DELETE', undefined]
      ]) {
        const res = await call(pathname, { method, body });
        assert.equal(res.status, 403, `${method} ${pathname}`);
        assert.match(res.data.error, /Managed in repo/);
      }
      // Team notes and pins follow the console: they still save, and nothing is written to the repo.
      const notes = await call('/api/notes', { method: 'PUT', body: { title: 'x', markdown: 'y' } });
      assert.equal(notes.status, 200);
      assert.equal(notes.data.markdown, 'y');
      assert.equal((await call('/api/config/pinned-outputs', { method: 'PUT', body: { projectId: 'p', outputKey: 'k' } })).status, 200);
      await srv.repoSync.whenIdle();
      assert.match((await call('/api/repo')).data.lastBackgroundSync.skipped, /read-only|No GitHub token/);
      assert.equal(github.head(), before);
      assert.equal(github.pulls.length, 0);
      const repo = (await call('/api/repo')).data;
      assert.equal(repo.effectiveMode, 'read-only');
      const exp = await call('/api/repo/export', { method: 'POST', body: {} });
      assert.equal(exp.status, 403);
    } finally {
      await srv.close();
    }
  }
});

test('rollback in pull-request mode opens a PR restoring the folder exactly', async () => {
  const { srv, github, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    const original = github.head();
    github.pushFiles(
      {
        'workplane/notes.md': '# Later notes\n\nChanged.\n',
        'workplane/skills/extra/SKILL.md': '---\nname: extra\ndescription: Added later\n---\n\nExtra skill.\n'
      },
      { message: 'Later change' }
    );
    await srv.repoSync.importNow();

    const history = (await call('/api/repo/history')).data.commits;
    assert.equal(history[0].message, 'Later change');
    assert.equal(history[0].applied, true);
    assert.equal(history.at(-1).sha, original);

    const res = await call('/api/repo/rollback', { method: 'POST', body: { sha: original } });
    assert.equal(res.status, 200);
    assert.equal(res.data.mode, 'pull-request');
    const pr = github.pulls[0];
    assert.equal(pr.title, `Workplane: roll back to ${original.slice(0, 7)} (by admin)`);
    assert.match(pr.head, /^workplane\/rollback-/);
    const prFiles = github.filesAt(github.branches.get(pr.head));
    const originalFiles = github.filesAt(original);
    assert.deepEqual([...prFiles.entries()].sort(), [...originalFiles.entries()].sort());

    const audit = (await call('/api/repo')).data.audit;
    assert.ok(audit.some((e) => e.action === 'rollback-pr' && e.pr === 1));
  } finally {
    await srv.close();
  }
});

test('rollback in direct mode commits the restore and imports it', async () => {
  const { srv, github, call } = await startRepoServer({ env: { REPO_SYNC_MODE: 'direct' } });
  try {
    await srv.repoSync.importNow();
    const original = github.head();
    github.pushFiles(
      { 'workplane/console.json': await consoleJsonWith({ title: 'Later Team' }), 'workplane/notes.md': '# Later notes\n\nChanged.\n' },
      { message: 'Later change' }
    );
    await srv.repoSync.importNow();
    assert.equal((await call('/api/config')).data.title, 'Later Team');
    assert.equal((await call('/api/notes')).data.title, 'Later notes', 'notes unchanged in the console follow the repo');

    await srv.store.saveNotes({ title: 'Console notes', markdown: 'Kept' }, 'admin');
    const res = await call('/api/repo/rollback', { method: 'POST', body: { sha: original } });
    assert.equal(res.data.mode, 'direct');
    assert.equal(github.commit(github.head()).message, `Workplane: roll back to ${original.slice(0, 7)} (by admin)`);
    assert.equal((await call('/api/config')).data.title, 'Platform Team');
    assert.equal((await call('/api/notes')).data.title, 'Console notes', 'a rollback leaves the console notes alone');
    assert.ok((await call('/api/repo')).data.audit.some((e) => e.action === 'rollback'));
  } finally {
    await srv.close();
  }
});

test('an empty folder offers export, which opens one PR with every file and no secrets or emails', async () => {
  const { srv, github, call } = await startRepoServer({
    files: { 'README.md': '# Some repo\n' },
    env: { SESSION_SECRET: TEST_SESSION_SECRET }
  });
  try {
    const first = await srv.repoSync.importNow();
    assert.equal(first.empty, true);
    assert.equal((await call('/api/repo')).data.emptyFolder, true);

    // Put personal data in places that must not leak: notes, an AI usage record and user prefs.
    await call('/api/notes', { method: 'PUT', body: { title: 'Notes', markdown: 'Ask user@corp.example for access.' } });
    await srv.store.addTokenUsage(10, 10, { email: 'user@corp.example' });
    await srv.store.updateUserPrefs('user@corp.example', { optionalAppIds: ['x'] });
    const minted = (await call('/api/mcp-tokens', { method: 'POST', body: { label: 'agent', ttlDays: 7 } })).data.token;

    const res = await call('/api/repo/export', { method: 'POST', body: {} });
    assert.equal(res.status, 200);
    assert.equal(res.data.pendingReview.number, 1);
    const pr = github.pulls[0];
    assert.equal(pr.title, 'Workplane: export the current console (by admin)');
    const files = github.filesAt(github.branches.get(pr.head));
    const exported = [...files.keys()].filter((p) => p.startsWith('workplane/'));
    for (const f of ['workplane/console.json', 'workplane/notes.md', 'workplane/catalog.json', 'workplane/README.md']) {
      assert.ok(exported.includes(f), `${f} exported`);
    }
    assert.ok(exported.some((p) => p.startsWith('workplane/skills/') && p.endsWith('/SKILL.md')));

    const everything = [...files.values()].join('\n') + pr.body + pr.title;
    for (const secret of [FAKE_GITHUB_TOKEN, TEST_SESSION_SECRET, TEST_WEBHOOK_SECRET, minted, 'user@corp.example', ADMIN]) {
      assert.ok(!everything.includes(secret), `leaked ${secret.slice(0, 8)}…`);
    }
    assert.match(files.get('workplane/notes.md'), /\[email removed\]/);
    assert.match(files.get('workplane/README.md'), /Workplane/);
  } finally {
    await srv.close();
  }
});

test('the GitHub token never reaches the browser', async () => {
  const { srv, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    for (const pathname of ['/api/me', '/api/config', '/api/repo', '/api/repo/history', '/AGENTS.md', '/.well-known/llms.txt']) {
      const res = await call(pathname);
      assert.equal(res.status, 200, pathname);
      assert.ok(!res.text.includes(FAKE_GITHUB_TOKEN), `${pathname} leaks the token`);
      assert.ok(!res.text.includes(TEST_WEBHOOK_SECRET), `${pathname} leaks the webhook secret`);
    }
    const repo = (await call('/api/repo')).data;
    assert.equal(repo.tokenConfigured, true);
    assert.equal(repo.capability.canWrite, true);
    assert.equal(repo.webhook.url.endsWith('/hooks/github'), true);
  } finally {
    await srv.close();
  }
});

test('only Admins can sync, export, roll back or relink; MCP tokens cannot call repo routes', async () => {
  const { srv, call } = await startRepoServer();
  try {
    const userCookie = srv.cookieFor('user@corp.example', 'user');
    for (const [pathname, method] of [
      ['/api/repo/sync', 'POST'],
      ['/api/repo/export', 'POST'],
      ['/api/repo/rollback', 'POST'],
      ['/api/repo', 'PUT'],
      ['/api/repo/history', 'GET']
    ]) {
      const res = await fetch(`${srv.baseUrl}${pathname}`, {
        method,
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : '{}'
      });
      assert.equal(res.status, 403, `${method} ${pathname}`);
    }
    const minted = (await call('/api/mcp-tokens', { method: 'POST', body: { label: 'agent', ttlDays: 7 } })).data.token;
    const res = await fetch(`${srv.baseUrl}/api/repo/sync`, { method: 'POST', headers: { Authorization: `Bearer ${minted}` } });
    assert.equal(res.status, 403);
  } finally {
    await srv.close();
  }
});

test('Admins can link a repo at runtime in Settings; the token still comes only from the deploy input', async () => {
  const github = fakeGithub({ files: await loadRepoFixture('valid') });
  const srv = await startServer({ ...PROD_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN }, { iamService: fakeIamService(), githubFetch: github.fetch });
  try {
    const cookie = srv.cookieFor(ADMIN, 'admin');
    const put = (body) =>
      fetch(`${srv.baseUrl}/api/repo`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put({ repo: 'not a repo' })).status, 400);
    assert.equal((await put({ repo: 'acme/workplane-config', path: '../etc' })).status, 400);
    const ok = await put({ repo: 'https://github.com/acme/workplane-config', branch: 'main', path: 'workplane', mode: 'direct', token: 'ignored' });
    assert.equal(ok.status, 200);
    const data = await ok.json();
    assert.equal(data.repo.repo, 'acme/workplane-config');
    assert.equal(data.repo.source, 'settings');
    assert.equal(data.repo.lastApplied.commitSha, github.head());
    assert.ok(!JSON.stringify(data).includes('ignored'));

    const off = await put({ disconnect: true });
    assert.equal((await off.json()).repo.connected, false);
  } finally {
    await srv.close();
  }
});

test('MCP get_team_repo and list_config_history are read-only views of the repo', async () => {
  const { srv, call } = await startRepoServer();
  try {
    await srv.repoSync.importNow();
    await call('/api/catalog/team-das', { method: 'POST', body: { id: 'da-vpc', name: 'deploy-arch-vpc', label: 'VPC' } });
    const minted = (await call('/api/mcp-tokens', { method: 'POST', body: { label: 'agent', ttlDays: 7 } })).data.token;
    const rpc = async (name) => {
      const res = await fetch(`${srv.baseUrl}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${minted}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } })
      });
      const data = await res.json();
      assert.equal(data.result.isError, false);
      return JSON.parse(data.result.content[0].text);
    };
    const repo = await rpc('get_team_repo');
    assert.equal(repo.connected, true);
    assert.equal(repo.repo, 'acme/workplane-config');
    assert.equal(repo.path, 'workplane');
    assert.equal(repo.syncMode, 'pull-request');
    assert.equal(repo.pendingPullRequests[0].number, 1);
    assert.ok(repo.lastAppliedCommit.commitSha);
    assert.ok(!JSON.stringify(repo).includes(FAKE_GITHUB_TOKEN));

    const hist = await rpc('list_config_history');
    assert.equal(hist.commits.length, 1);
    assert.equal(hist.commits[0].message, 'Initial commit');

    const llms = await (await fetch(`${srv.baseUrl}/.well-known/llms.txt`)).text();
    assert.match(llms, /Configuration as code/);
    assert.match(llms, /pull requests/);
  } finally {
    await srv.close();
  }
});

test('project cards get the latest release and CI status, and failing CI adds a yellow status pulse item', async () => {
  const projectsService = {
    listProjects: async () => [
      { id: 'p1', name: 'prod-internal-radio', region: 'us-south', configCount: 1, status: 'deployed', statusLabel: 'Deployed', statusTone: 'green', outputs: [] }
    ],
    getProjectOutputs: async () => ({})
  };
  const { srv, github, call } = await startRepoServer({
    gh: { otherRepos: { 'acme/radio-app': { release: 'v1.4.0', ci: 'failure' } } },
    overrides: { projectsService }
  });
  try {
    await srv.repoSync.importNow();
    const insights = (await call('/api/repo/insights')).data;
    assert.equal(insights.projects.p1.release.tag, 'v1.4.0');
    assert.equal(insights.projects.p1.ci.conclusion, 'failure');
    assert.equal(insights.offerings['radio-app'].repo, 'acme/radio-app');

    const calls = github.requests.length;
    await call('/api/repo/insights');
    assert.equal(github.requests.length, calls, 'insights are cached');

    const status = (await call('/api/status')).data;
    const ci = status.blocks.find((b) => b.id === 'ci-p1');
    assert.equal(ci.tone, 'yellow');
    assert.match(ci.text, /prod-internal-radio/);
  } finally {
    await srv.close();
  }
});

test('demo mode can run against a built-in fake repo, including merge', async () => {
  const demo = await startServer({ DEMO_MODE: 'true', DEMO_REPO: 'true' });
  try {
    const get = async (p, opts = {}) => (await fetch(`${demo.baseUrl}${p}`, opts)).json();
    await demo.repoSync.importNow();
    let repo = await get('/api/repo');
    assert.equal(repo.demo, true);
    assert.equal(repo.emptyFolder, true);
    const exp = await get('/api/repo/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(exp.pendingReview.number, 1);
    await get('/api/demo/repo/merge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number: 1 }) });
    repo = await get('/api/repo');
    assert.equal(repo.emptyFolder, false);
    assert.ok(repo.lastApplied.commitSha);
    assert.deepEqual(repo.pendingPrs, []);
  } finally {
    await demo.close();
  }
});

test('a folder without notes.md or catalog.json leaves the console notes and team catalog alone', async () => {
  const fixture = await loadRepoFixture('valid');
  const { srv, call } = await startRepoServer({ files: { 'workplane/console.json': fixture['workplane/console.json'] } });
  try {
    await srv.store.updateConfig({ teamCatalogDAs: [{ id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc', label: 'VPC Landing Zone' }] });
    const notesBefore = (await call('/api/notes')).data;
    const result = await srv.repoSync.importNow();
    assert.equal(result.ok, true);
    assert.equal((await call('/api/config')).data.title, 'Platform Team');
    assert.equal((await call('/api/notes')).data.markdown, notesBefore.markdown);
    assert.deepEqual((await call('/api/config')).data.teamCatalogDAs.map((d) => d.id), ['da-vpc-landing-zone']);
  } finally {
    await srv.close();
  }
});
