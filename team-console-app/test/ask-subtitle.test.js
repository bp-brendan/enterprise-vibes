import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';
import { DEFAULT_ASK_SUBTITLE } from '../public/themes.js';
import { ADMIN_SETTINGS, CONSOLE_SCHEMA, validate } from '../src/repo/schemas.js';
import { configPatchFromConsoleJson, consoleJsonFromConfig } from '../src/repo/export.js';

test('Ask subtitle: an Admin setting (schema, fleet key, repo round trip) with the current text as default', async () => {
  assert.equal(DEFAULT_ASK_SUBTITLE, 'How can I help your team today?');
  assert.equal(ADMIN_SETTINGS['assistant.subtitle'].field, 'assistantSubtitle');
  assert.equal(validate(CONSOLE_SCHEMA.properties.assistant, { subtitle: 'x'.repeat(81) }).length > 0, true, 'at most 80');
  const json = consoleJsonFromConfig({ assistantSubtitle: 'What should we ship today?' });
  assert.equal(json.assistant.subtitle, 'What should we ship today?');
  assert.equal(configPatchFromConsoleJson(json).assistantSubtitle, 'What should we ship today?');
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /\$\('tc-hero-sub'\)\.textContent = cfg\?\.assistantSubtitle \|\| DEFAULT_ASK_SUBTITLE;/, 'textContent, never HTML');
  assert.match(app, /withRestoreDefault\(assistantSubIn, DEFAULT_ASK_SUBTITLE, 'Ask subtitle'\)/);
  assert.match(app, /lockControls\(assistantSubIn, 'assistantSubtitle'\)/);
});

test('Ask subtitle: saved plain text, served in the first paint (escaped)', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    await srv.store.updateConfig({ assistantSubtitle: 'Ship <b>safely</b>\u0007 today' });
    const cfg = await srv.store.getConfig();
    assert.equal(cfg.assistantSubtitle, 'Ship <b>safely</b> today');
    const html = await (await fetch(`${srv.baseUrl}/`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).text();
    assert.match(html, /<p class="tc-hero-sub" id="tc-hero-sub">Ship &lt;b&gt;safely&lt;\/b&gt; today<\/p>/);
    await srv.store.updateConfig({ assistantSubtitle: '   ' });
    assert.equal((await srv.store.getConfig()).assistantSubtitle, DEFAULT_ASK_SUBTITLE, 'blank goes back to the default');
  } finally {
    await srv.close();
  }
});
