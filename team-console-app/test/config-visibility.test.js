import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { fakeIamService, makeTempDir, PROD_ENV, startServer } from './helpers.js';

async function withStore(fn, seedConfig = null) {
  const dir = await makeTempDir('tc-cfg-');
  try {
    const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'false' });
    if (seedConfig) {
      // Write a saved config as an older version would have left it.
      const base = await createStore(cfg).getConfig();
      await fs.writeFile(path.join(dir, 'console-config.json'), JSON.stringify({ ...base, ...seedConfig }));
    }
    await fn(createStore(cfg), dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test("brand logo migration: a saved 'grid' nobody chose becomes the new 'team' mark", async () => {
  await withStore(async (store) => {
    assert.equal((await store.getConfig()).brandIcon, 'team');
  }, { brandIcon: 'grid', brandIconChosen: undefined });
});

test("brand logo migration: a 'grid' logo an Admin chose is kept", async () => {
  await withStore(async (store) => {
    assert.equal((await store.getConfig()).brandIcon, 'grid');
  }, { brandIcon: 'grid', brandIconChosen: true });
});

test('choosing a logo records the choice so it survives later loads', async () => {
  await withStore(async (store, dir) => {
    const saved = await store.updateConfig({ brandIcon: 'grid' });
    assert.equal(saved.brandIcon, 'grid');
    assert.equal(saved.brandIconChosen, true);
    const reloaded = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'false' }));
    assert.equal((await reloaded.getConfig()).brandIcon, 'grid');
  });
});

test('saving other settings is not choosing a logo: an unchosen grid still migrates', async () => {
  await withStore(async (store) => {
    const saved = await store.updateConfig({ title: 'Platform Team' });
    assert.equal(saved.title, 'Platform Team');
    assert.equal(saved.brandIcon, 'team');
    assert.notEqual(saved.brandIconChosen, true);
  }, { brandIcon: 'grid' });
});

test('app visibility normalises old values: required/optional/hidden become included/available/excluded', async () => {
  await withStore(async (store) => {
    const saved = await store.updateConfig({
      apps: [
        { id: 'a', name: 'A', url: 'https://cloud.ibm.com/a', visibility: 'required' },
        { id: 'b', name: 'B', url: 'https://cloud.ibm.com/b', visibility: 'optional' },
        { id: 'c', name: 'C', url: 'https://cloud.ibm.com/c', visibility: 'hidden' },
        { id: 'd', name: 'D', url: 'https://cloud.ibm.com/d', visibility: 'something-else' }
      ]
    });
    assert.deepEqual(saved.apps.map((a) => a.visibility), ['included', 'available', 'excluded', 'included']);
  });
});

test('duplicate apps and non-https app URLs are refused on save', async () => {
  await withStore(async (store) => {
    await assert.rejects(
      store.updateConfig({
        apps: [
          { id: 'a', name: 'A', url: 'https://cloud.ibm.com/a' },
          { id: 'b', name: 'B', url: 'https://cloud.ibm.com/a/' }
        ]
      }),
      /Duplicate app/
    );
    await assert.rejects(store.updateConfig({ apps: [{ id: 'x', name: 'X', url: 'http://cloud.ibm.com/x' }] }), /https/);
  });
});

test('HTTP: Users never see Excluded apps, Admins see all, and pins only take Available apps', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const user = srv.cookieFor('user@corp.example');
    const put = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({
        apps: [
          { id: 'inc', name: 'Included', url: 'https://cloud.ibm.com/inc', visibility: 'included' },
          { id: 'avl', name: 'Available', url: 'https://cloud.ibm.com/avl', visibility: 'available' },
          { id: 'exc', name: 'Excluded', url: 'https://cloud.ibm.com/exc', visibility: 'excluded' }
        ]
      })
    });
    assert.equal(put.status, 200);

    const userCfg = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: user } })).json();
    assert.deepEqual(userCfg.apps.map((a) => a.id), ['inc', 'avl']);
    const adminCfg = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: admin } })).json();
    assert.deepEqual(adminCfg.apps.map((a) => a.id), ['inc', 'avl', 'exc']);

    const pin = await fetch(`${srv.baseUrl}/api/me/app-prefs`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: user },
      body: JSON.stringify({ optionalAppIds: ['avl', 'exc', 'inc', 'nope'] })
    });
    assert.deepEqual((await pin.json()).optionalAppIds, ['avl']);

    // Pins are personal: the Admin has none.
    const adminPrefs = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: admin } })).json();
    assert.deepEqual(adminPrefs.userOptionalApps, []);

    // Turning the app to Excluded drops it from the person's pins on the next save.
    await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ apps: adminCfg.apps.map((a) => (a.id === 'avl' ? { ...a, visibility: 'excluded' } : a)) })
    });
    const repin = await fetch(`${srv.baseUrl}/api/me/app-prefs`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: user },
      body: JSON.stringify({ optionalAppIds: ['avl'] })
    });
    assert.deepEqual((await repin.json()).optionalAppIds, []);
  } finally {
    await srv.close();
  }
});

test('pinned project outputs toggle, stay unique, and need a project and key', async () => {
  await withStore(async (store) => {
    let pins = await store.updatePinnedOutputs('p1', 'app_url');
    assert.deepEqual(pins.p1, ['app_url']);
    pins = await store.updatePinnedOutputs('p1', 'vpc_id', true);
    pins = await store.updatePinnedOutputs('p1', 'vpc_id', true);
    assert.deepEqual(pins.p1, ['vpc_id', 'app_url']);
    pins = await store.updatePinnedOutputs('p1', 'app_url');
    assert.deepEqual(pins.p1, ['vpc_id']);
    await assert.rejects(store.updatePinnedOutputs('', 'x'), { statusCode: 400 });
  });
});
