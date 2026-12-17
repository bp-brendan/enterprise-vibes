// Passkey sign-in in a real browser, with Chrome's virtual authenticator (smoke.mjs runs this for the Clubhouse): the
// owner's launch link, a closed prompt, a second device, signing out and in, and a colleague's invite link through to a
// hosted tool. On localhost: the studio and the site are two origins, as they are when deployed.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { newPage, startServer } from './lib.mjs';

const STUDIO = 'http://localhost:8196';
const SITE = 'http://127.0.0.1:8197';
const LAUNCH = 'e2e-launch-token-passkeys';

export async function addDevice(page, transport = 'internal') {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport, hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
  });
  return { unlock: (isUserVerified) => cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified }), remove: () => cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId }) };
}

export async function passkeyJourney(browser, { viewports, fail, note, axe, shot }) {
  for (const vp of viewports) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'e2e-passkeys-'));
    const shared = {
      LOCAL_DATA_DIR: dir, DATA_DIR: dir, SIGNIN_METHOD: 'passkey', ADMIN_EMAIL: 'owner@example.com', SHARE_MODE: 'users', COLLEAGUE_ACCESS: 'invite', WATSONX_MOCK: 'true',
      SHARE_SECRET: 'e2e-share-secret-0123456789abcdef0123456789' // pragma: allowlist secret
    };
    const servers = [];
    const open = [];
    const at = `clubhouse ${vp.name} passkeys`;
    const check = (name, ok, got = '') => { if (!ok) fail(`${at}: ${name} ${JSON.stringify(got)}`); };
    const person = async () => {
      const p = await newPage(browser, vp, 'http://');
      open.push(p.context);
      return p;
    };
    const text = async (page, sel, want) => {
      const ok = await page.locator(sel, { hasText: want }).first().waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
      check(`"${want}" is shown`, ok, ok ? '' : await page.locator(sel).allTextContents());
    };
    try {
      servers.push(await startServer({ name: 'passkey-studio', cwd: 'app', port: 8196, env: { ...shared, SITE_ORIGIN: SITE, BOOTSTRAP_TOKEN: LAUNCH, BOOTSTRAP_TOKEN_ISSUED_AT: new Date().toISOString(), SESSION_SECRET: 'e2e-session-secret-0123456789abcdef0123' } })); // pragma: allowlist secret
      servers.push(await startServer({ name: 'passkey-site', cwd: 'app', port: 8197, env: { ...shared, APP_ROLE: 'site', STUDIO_ORIGIN: STUDIO } }));

      // The owner: launch link, a prompt that fails, then a passkey.
      const { page, errors } = await person();
      const device = await addDevice(page);
      await page.goto(`${STUDIO}/auth/bootstrap?token=${LAUNCH}`);
      await text(page, '#pkBtn', 'Create passkey');
      check('the link is out of the address', !page.url().includes(LAUNCH), page.url());
      await axe(page, `${at} create`);
      await shot(page, 'clubhouse', vp, 'passkey-create');
      await device.unlock(false);
      await page.locator('#pkBtn').click();
      await text(page, '#pkError', 'Your link still works');
      await axe(page, `${at} closed prompt`);
      await device.unlock(true);
      await page.locator('#pkBtn').focus();
      await page.keyboard.press('Enter');
      await text(page, '#pkTitle', "You're signed in");
      await axe(page, `${at} signed in`);
      await shot(page, 'clubhouse', vp, 'passkey-signed-in');

      // A second device, in the studio.
      await page.locator('#pkMore').click();
      await page.locator('#passkeyModal').waitFor({ state: 'visible' });
      await page.locator('#passkeyList li').first().waitFor({ state: 'visible' });
      check('one passkey asks for a second', await page.locator('#passkeyHint').isVisible());
      await page.locator('#passkeyAddBtn').click();
      await text(page, '#passkeyMsg', 'already has a passkey');
      await device.remove();
      const key = await addDevice(page, 'usb');
      await page.locator('#passkeyAddBtn').click();
      await text(page, '#passkeyMsg', 'Passkey added.');
      check('two passkeys, and no hint', (await page.locator('#passkeyList li').count()) === 2 && !(await page.locator('#passkeyHint').isVisible()));
      await page.locator('#passkeyList button', { hasText: 'Rename' }).nth(1).click();
      await page.keyboard.type('Security key');
      await page.keyboard.press('Enter');
      await text(page, '#passkeyList', 'Security key');
      await axe(page, `${at} list`, '#passkeyModal');
      await shot(page, 'clubhouse', vp, 'passkey-list');
      // Removing one when the sign-in is more than 10 minutes old (the server's first answer says so): confirm, then it goes.
      await page.route('**/api/passkeys/*', (route) => route.fulfill({ status: 403, json: { error: "Confirm it's you with your passkey first.", code: 'confirm' } }), { times: 1 });
      page.once('dialog', (d) => d.accept());
      await page.locator('#passkeyList button', { hasText: 'Remove' }).first().click();
      await text(page, '#passkeyMsg', 'Removed "');
      check('one left, and still signed in', (await page.locator('#passkeyList li').count()) === 1);
      await page.frameLocator('#previewFrame').locator('body').waitFor({ state: 'attached' });
      await key.remove();
      const key2 = await addDevice(page, 'usb');
      await page.locator('#passkeyAddBtn').click();
      await text(page, '#passkeyMsg', 'Passkey added.');
      page.once('dialog', (d) => d.accept());
      await page.locator('#passkeyList button', { hasText: 'Remove' }).first().click();
      await page.waitForURL(/\/auth\/login/); // that was the one this session used
      await page.locator('#pkBtn').click();
      await page.waitForURL(/\/studio$/);
      await page.locator('#moreMenuBtn').waitFor({ state: 'visible' });

      // A colleague: invite link, passkey, straight on to the tool, and no studio.
      await page.context().request.put(`${STUDIO}/api/site/file`, { headers: { Origin: STUDIO }, data: { path: 'index.html', content: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Tool</title></head><body><h1>Team tool</h1></body></html>' } });
      await page.locator('#moreMenuBtn').click();
      await page.locator('#peopleItem').click();
      await page.locator('#peopleFlyout.is-open').waitFor();
      await page.locator('#peopleEmailInput').fill('blake@example.com');
      await page.locator('#peopleEmailInput').press('Enter'); // not whatever has the focus once the panel is open
      await page.locator('#peopleLinkUrl').waitFor({ state: 'visible' });
      const link = await page.locator('#peopleLinkUrl').inputValue();
      await page.waitForTimeout(400);
      await axe(page, `${at} invite link`, '#peoplePanel');
      await shot(page, 'clubhouse', vp, 'passkey-invite');
      const colleague = await person();
      await addDevice(colleague.page);
      await colleague.page.goto(link);
      await text(colleague.page, '#pkText', 'blake@example.com');
      await colleague.page.locator('#pkBtn').click();
      await text(colleague.page, 'h1', 'Team tool');
      check('the colleague is on the site', colleague.page.url().startsWith(SITE), colleague.page.url());
      check('and has no studio session', !(await colleague.context.cookies(STUDIO)).some((c) => /session/.test(c.name)));
      await colleague.context.clearCookies();
      await colleague.page.goto(`${SITE}/index.html`);
      await text(colleague.page, '#pkTitle', 'Sign in to open this tool');
      await axe(colleague.page, `${at} tool sign-in`);
      await colleague.page.locator('#pkBtn').click();
      await text(colleague.page, 'h1', 'Team tool');
      await colleague.page.goto(`${STUDIO}/studio`);
      await colleague.page.locator('#pkBtn').click();
      await text(colleague.page, '#pkError', 'only for its owner');
      await key2.remove();
      for (const e of [...errors, ...colleague.errors]) fail(`${at}: ${e}`);

      // A browser without passkeys.
      const old = await person();
      await old.page.addInitScript(() => { delete window.PublicKeyCredential; });
      await old.page.goto(`${STUDIO}/auth/login`);
      await text(old.page, '#pkTitle', "This browser can't use passkeys");
      note(at);
    } catch (err) {
      fail(`${at}: ${err.message.split('\n').slice(0, 6).join(' / ')}`);
    } finally {
      for (const c of open) await c.close();
      for (const s of servers) s.stop();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}
