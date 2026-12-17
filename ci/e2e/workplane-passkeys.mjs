// Passkey sign-in to Workplane in a real browser, with Chrome's virtual authenticator (smoke.mjs runs this): the launch
// link, a second device from the profile, an Admin's invite link through to a member's Home, and Reset sign-in. The
// access groups are a list here: IBM Cloud is never asked.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../team-console-app/src/config.js';
import { createTeamConsoleServer } from '../../team-console-app/src/server.js';
import { newPage } from './lib.mjs';
import { addDevice } from './passkeys.mjs';

const HOME = 'http://localhost:8198';
const LAUNCH = 'e2e-launch-token-workplane';
const [KIM, SAM, BLAKE] = ['kim', 'sam', 'blake'].map((n) => `${n}@workplane.example`);

async function start(dir, roles) {
  const env = {
    STORAGE_MODE: 'local', DATA_DIR: dir, PORT: '8198', PUBLIC_BASE_URL: HOME, SIGNIN_METHOD: 'passkey', DEMO_MODE: 'false', WATSONX_MOCK: 'true', DISABLE_LIVE_STATUS_FETCH: 'true',
    ADMIN_EMAILS: `${KIM},${SAM}`, USERS_ACCESS_GROUP_ID: 'AccessGroupId-users', ADMINS_ACCESS_GROUP_ID: 'AccessGroupId-admins', RESOURCE_GROUP_NAME: 'team-rg',
    BOOTSTRAP_TOKEN: LAUNCH, BOOTSTRAP_TOKEN_ISSUED_AT: new Date().toISOString(), SESSION_SECRET: 'e2e-session-secret-0123456789abcdef0123' // pragma: allowlist secret
  };
  const name = (email) => email[0].toUpperCase() + email.slice(1).split('@')[0];
  const people = () => [...roles].map(([email, role]) => ({ iamId: `IBMid-${email}`, email, name: name(email), initials: email[0].toUpperCase(), role, status: 'ACTIVE' }));
  const { server } = createTeamConsoleServer(loadConfig(env), {
    env,
    skipCatalogImporter: true,
    iamService: {
      invitesEnabled: true,
      listTeam: async () => ({ usersGroupId: 'AccessGroupId-users', adminsGroupId: 'AccessGroupId-admins', members: people() }),
      listAccountUsers: async () => people(),
      resolveMembership: async (email) => roles.get(email) || 'none',
      isNotAdmin: async (email) => roles.get(email) !== 'admin',
      setMemberRole: async (iamId, role) => {
        roles.set(iamId.replace('IBMid-', ''), role);
        return { iamId, role };
      }
    }
  });
  await new Promise((resolve) => server.listen(8198, resolve));
  return () => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  });
}

export async function passkeyJourney(browser, { viewports, fail, note, axe, shot }) {
  for (const vp of viewports) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'e2e-wp-passkeys-'));
    const roles = new Map([[KIM, 'admin'], [SAM, 'admin'], [BLAKE, 'user']]);
    const open = [];
    let stop = async () => {};
    const at = `workplane ${vp.name} passkeys`;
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
      stop = await start(dir, roles);

      // The first Admin: the launch link asks which one they are; a closed prompt keeps it.
      const { page, errors } = await person();
      const device = await addDevice(page);
      await page.goto(`${HOME}/launch?token=${LAUNCH}`);
      await text(page, '#si-go', 'Create passkey');
      check('the link is out of the address', !page.url().includes(LAUNCH), page.url());
      await axe(page, `${at} create`);
      await page.locator('#si-go').click();
      await text(page, '#si-error', 'Choose who you are');
      await page.keyboard.press('Space');
      check('the first Admin is chosen with the keyboard', await page.locator(`input[value="${KIM}"]`).isChecked());
      await shot(page, 'workplane', vp, 'passkey-create');
      await device.unlock(false);
      await page.locator('#si-go').click();
      await text(page, '#si-error', 'Your link still works');
      await axe(page, `${at} closed prompt`);
      await device.unlock(true);
      await page.locator('#si-go').focus();
      await page.keyboard.press('Enter');
      await text(page, '#si-title', 'You’re signed in');
      await axe(page, `${at} signed in`);
      await shot(page, 'workplane', vp, 'passkey-signed-in');

      // A second device, from the profile.
      const mine = '#tc-profile-passkeys';
      const drawerDone = () => page.waitForTimeout(400);
      await page.locator('#si-more').click();
      await page.locator(`${mine} li strong`).first().waitFor({ state: 'visible' });
      await text(page, mine, 'Add a second passkey');
      await page.locator(`${mine} button`, { hasText: 'Add a passkey' }).click();
      await text(page, mine, 'already has a passkey');
      await device.remove();
      const key = await addDevice(page, 'usb');
      await page.locator(`${mine} button`, { hasText: 'Add a passkey' }).click();
      await text(page, mine, 'Passkey added.');
      check('two passkeys, and no hint', (await page.locator(`${mine} li`).count()) === 2 && !(await page.locator(`${mine} .tc-info-callout`).isVisible()));
      await page.locator(`${mine} button`, { hasText: 'Rename' }).nth(1).click();
      await page.waitForTimeout(50);
      await page.keyboard.type('Security key');
      await page.keyboard.press('Enter');
      await text(page, `${mine} li`, 'Security key');
      await drawerDone();
      await axe(page, `${at} list`, '#tc-drawer');
      await shot(page, 'workplane', vp, 'passkey-list');
      // Removing one when the sign-in is more than 10 minutes old (the server's first answer says so): confirm, then it goes.
      await page.route('**/api/me/passkeys/*', (route) => route.fulfill({ status: 403, json: { error: 'Confirm it’s you with your passkey first.', code: 'confirm' } }), { times: 1 });
      const remove = page.locator(`${mine} li`).first().locator('button', { hasText: 'Remove' });
      await remove.click();
      await page.locator(`${mine} li`).first().locator('button', { hasText: 'Click again' }).click();
      await text(page, mine, 'Removed “');
      check('one left, which can not be removed', (await page.locator(`${mine} li`).count()) === 1 && await page.locator(`${mine} li button`, { hasText: 'Remove' }).isDisabled());
      await page.locator('#tc-drawer-close').click();

      // Manage team: an invite link for a member.
      const team = async () => {
        await page.locator('#tc-btn-team').click();
        await page.locator(`[data-member-email="${SAM}"]`).waitFor({ state: 'visible' });
        await drawerDone();
      };
      const row = (email) => page.locator(`[data-member-email="${email}"]`);
      await team();
      check('not your own', (await row(KIM).locator('button', { hasText: 'Invite link' }).count()) === 0);
      await text(page, `[data-member-email="${BLAKE}"]`, 'No passkey yet');
      await row(BLAKE).locator('button', { hasText: 'Invite link' }).click();
      await text(page, `[data-member-email="${BLAKE}"]`, 'Whoever opens it first becomes Blake');
      await text(page, `[data-member-email="${BLAKE}"]`, 'Invite link ready.');
      const link = await row(BLAKE).locator('.tc-copy-field-text').textContent();
      await drawerDone();
      await axe(page, `${at} invite link`, '#tc-drawer');
      await row(BLAKE).scrollIntoViewIfNeeded();
      await shot(page, 'workplane', vp, 'passkey-link');

      const blake = await person();
      await addDevice(blake.page);
      await blake.page.goto(link);
      await text(blake.page, '#si-text', BLAKE);
      await blake.page.locator('#si-go').click();
      await text(blake.page, '#si-title', 'You’re signed in');
      await blake.page.locator('#si-next').click();
      await blake.page.waitForLoadState('networkidle');
      await blake.page.locator('#tc-btn-team').click();
      await blake.page.locator(`[data-member-email="${SAM}"]`).waitFor({ state: 'visible' });
      check('a member sees nothing about signing in', !/passkey|invite link|reset sign-in/i.test(await blake.page.locator('#tc-drawer').textContent()));

      // Reset sign-in: out, and the passkey no longer works.
      await page.locator('#tc-drawer-close').click();
      await page.reload({ waitUntil: 'networkidle' });
      await team();
      await text(page, `[data-member-email="${BLAKE}"]`, '1 passkey');
      check('no invite link next to a passkey', (await row(BLAKE).locator('button', { hasText: 'nvite link' }).count()) === 0);
      await row(BLAKE).locator('button', { hasText: 'Reset sign-in' }).click();
      check('agent keys go too unless unticked', await row(BLAKE).getByLabel('Also revoke their agent keys').isChecked());
      await drawerDone();
      await axe(page, `${at} reset asks first`, '#tc-drawer');
      await row(BLAKE).scrollIntoViewIfNeeded();
      await shot(page, 'workplane', vp, 'passkey-reset-ask');
      await page.keyboard.press('Escape');
      check('Escape only closes the question', (await row(BLAKE).getByLabel('Also revoke their agent keys').count()) === 0 && await row(BLAKE).isVisible());
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await text(page, `[data-member-email="${BLAKE}"]`, '1 passkey removed');
      await drawerDone();
      await shot(page, 'workplane', vp, 'passkey-reset');
      await blake.context.clearCookies();
      await blake.page.goto(`${HOME}/`);
      await text(blake.page, '#si-title', 'Sign in');
      await axe(blake.page, `${at} sign-in`);
      await shot(blake.page, 'workplane', vp, 'passkey-sign-in');
      await blake.page.locator('#si-go').click();
      await text(blake.page, '#si-error', "can't be used to sign in here");

      // Back with a new link: Blake is told about the reset, and can look at it again in the profile.
      await row(BLAKE).locator('button', { hasText: 'Invite link' }).click();
      await text(page, `[data-member-email="${BLAKE}"]`, 'Invite link ready.');
      await blake.page.goto('about:blank');
      await blake.page.goto(await row(BLAKE).locator('.tc-copy-field-text').textContent());
      await blake.page.locator('#si-go').click();
      await text(blake.page, '#si-title', 'You’re signed in');
      await blake.page.locator('#si-next').click();
      await text(blake.page, '#tc-broadcast', 'reset your sign-in');
      await axe(blake.page, `${at} notice`);
      check('a nearly empty Home doesn’t scroll sideways', await blake.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), await blake.page.evaluate(() => document.documentElement.scrollWidth));
      await shot(blake.page, 'workplane', vp, 'passkey-notice');
      await blake.page.locator('#tc-broadcast button', { hasText: 'Review passkeys' }).click();
      await text(blake.page, mine, 'What Admins changed');
      await drawerDone();
      await axe(blake.page, `${at} notices in the profile`, '#tc-drawer');
      await shot(blake.page, 'workplane', vp, 'passkey-notices');
      await blake.page.locator('#tc-drawer-close').click();
      await drawerDone();
      await blake.page.locator('#tc-broadcast button', { hasText: 'Got it' }).click();
      await blake.page.reload({ waitUntil: 'networkidle' });
      check('seen once is enough', !/reset your sign-in/.test(await blake.page.locator('#tc-broadcast').textContent()));

      // Blake, an Admin for a while, opens the link made for Sam. When Blake stops being one, Sam's sign-in goes too.
      roles.set(BLAKE, 'admin');
      await blake.page.reload({ waitUntil: 'networkidle' });
      await blake.page.locator('#tc-btn-team').click();
      const forSam = blake.page.locator(`[data-member-email="${SAM}"]`);
      await forSam.locator('button', { hasText: 'Invite link' }).click();
      const samLink = await forSam.locator('.tc-copy-field-text').textContent();
      const asSam = await person();
      await addDevice(asSam.page);
      await asSam.page.goto(samLink);
      await asSam.page.locator('#si-go').click();
      await text(asSam.page, '#si-title', 'You’re signed in');
      await page.reload({ waitUntil: 'networkidle' });
      await team();
      await row(BLAKE).locator('button', { hasText: 'Make user' }).click();
      check('whoever got in through their links is reset unless unticked', await row(BLAKE).getByRole('checkbox', { name: 'Sam' }).isChecked());
      await drawerDone();
      await axe(page, `${at} an Admin stops being one`, '#tc-drawer');
      await row(BLAKE).scrollIntoViewIfNeeded();
      await shot(page, 'workplane', vp, 'passkey-inviter');
      await page.keyboard.press('Enter');
      await text(page, `[data-member-email="${SAM}"]`, 'No passkey yet');
      await text(page, `[data-member-email="${BLAKE}"]`, 'User');
      await asSam.page.goto(`${HOME}/`);
      await text(asSam.page, '#si-title', 'Sign in');

      // The same again, but this time the role goes in IBM Cloud itself: Home says so, and Kim chooses in Manage team.
      roles.set(BLAKE, 'admin');
      await blake.page.reload({ waitUntil: 'networkidle' });
      await blake.page.locator('#tc-btn-team').click();
      await forSam.locator('button', { hasText: 'Invite link' }).click();
      await text(blake.page, `[data-member-email="${SAM}"]`, 'Invite link ready.');
      await asSam.page.goto('about:blank');
      await asSam.page.goto(await forSam.locator('.tc-copy-field-text').textContent());
      await asSam.page.locator('#si-go').click();
      await text(asSam.page, '#si-title', 'You’re signed in');
      roles.set(BLAKE, 'user');
      await blake.page.reload({ waitUntil: 'networkidle' });
      check('a member isn’t told', !/Admin any more/.test(await blake.page.locator('#tc-broadcast').textContent()));
      await page.reload({ waitUntil: 'networkidle' });
      await text(page, '#tc-broadcast', `${BLAKE} isn’t an Admin any more`);
      await axe(page, `${at} a former Admin, on Home`);
      await shot(page, 'workplane', vp, 'passkey-former-home');
      await page.locator('#tc-broadcast button', { hasText: 'Check them' }).click();
      const former = page.locator(`[data-former-admin="${BLAKE}"]`);
      await former.getByRole('checkbox', { name: 'Sam' }).waitFor({ state: 'visible' });
      await drawerDone();
      await axe(page, `${at} a former Admin, in Manage team`, '#tc-drawer');
      await shot(page, 'workplane', vp, 'passkey-former');
      await page.keyboard.press('Enter');
      await text(page, `[data-member-email="${SAM}"]`, 'No passkey yet');
      check('settled', (await former.count()) === 0 && !/Admin any more/.test(await page.locator('#tc-broadcast').textContent()));
      await asSam.page.goto(`${HOME}/`);
      await text(asSam.page, '#si-title', 'Sign in');
      await key.remove();
      for (const e of [...errors, ...blake.errors]) if (!/40[13]/.test(e)) fail(`${at}: ${e}`);

      // A browser without passkeys.
      const old = await person();
      await old.page.addInitScript(() => { delete window.PublicKeyCredential; });
      await old.page.goto(`${HOME}/auth/login`);
      await text(old.page, '#si-title', 'This browser can’t use passkeys');
      note(at);
    } catch (err) {
      fail(`${at}: ${err.message.split('\n').slice(0, 6).join(' / ')}`);
    } finally {
      for (const c of open) await c.close();
      await stop();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}
