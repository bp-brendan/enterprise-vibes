// What Workplane's wider access must not change (only an Admin adds a project from outside its group), and signing in
// again without losing the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createFakeIbmCloud } from './fakes/ibmCloud.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const ENV = { ...PROD_ENV, RESOURCE_GROUP_NAME: 'team-rg', RESOURCE_GROUP_ID: 'a'.repeat(32) };

test('import: a member cannot add a project from outside the group, even one Workplane can see; an Admin can', async () => {
  const cloud = createFakeIbmCloud({ groups: { 'team-rg': 'a'.repeat(32) } });
  const theirs = cloud.createInConsole('payroll', 'their-rg');
  const ours = cloud.createInConsole('web-dev');
  let srv;
  const svc = createProjectsService(loadConfig({ STORAGE_MODE: 'local', DEMO_MODE: 'false', ...ENV }), { iamClient: cloud.iamClient, fetchImpl: cloud.fetch, importedProjectIds: async () => (await srv.store.getConfig()).importedProjects || [] });
  srv = await startServer(ENV, { iamService: fakeIamService(), projectsService: svc });
  const call = async (who, method, path, body) => {
    const res = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  const add = (who, project) => call(who, 'POST', '/api/projects/import', { project });
  const names = async () => (await call(USER, 'GET', '/api/projects')).data.projects.map((p) => p.name).sort();
  try {
    const refused = await add(USER, theirs.id);
    assert.deepEqual([refused.data.visible, refused.data.needsAdmin], [false, true]);
    assert.ok(!JSON.stringify(refused.data).includes('payroll'), 'not even its name');
    assert.deepEqual(await names(), ['web-dev']);
    assert.equal((await add(USER, ours.id)).data.visible, true, 'their own group is fine');
    assert.equal((await add(ADMIN, theirs.id)).data.visible, true);
    assert.deepEqual(await names(), ['payroll', 'web-dev']);
    assert.equal((await add(USER, theirs.id)).data.visible, true, 'already on the list');
  } finally {
    await srv.close();
  }
});

test('signed out: the API says where to sign in, and a sign-in can end on the page that closes its tab, nowhere else', async () => {
  const srv = await startServer(ENV, { iamService: fakeIamService() });
  try {
    const res = await fetch(`${srv.baseUrl}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).loginUrl, '/auth/login');
    const anonymous = await fetch(`${srv.baseUrl}/auth/signed-in`, { redirect: 'manual' });
    assert.equal(anonymous.headers.get('location'), '/auth/login', 'it never claims a sign-in that did not happen');
    const page = await fetch(`${srv.baseUrl}/auth/signed-in`, { headers: { Cookie: srv.cookieFor(USER, 'user') } });
    const html = await page.text();
    assert.match(html, /You’re signed in/);
    assert.match(html, /<script src="\/signedIn\.js"><\/script>/, 'the CSP allows no inline script');
    assert.match(await (await fetch(`${srv.baseUrl}/signedIn.js`)).text(), /window\.close\(\);/);
  } finally {
    await srv.close();
  }
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /if \(res\.status === 401 && data\?\.loginUrl\)/);
  assert.match(js, /me\.user\?\.email !== state\.me\?\.user\?\.email/, 'someone else signing in starts the page over');
});
