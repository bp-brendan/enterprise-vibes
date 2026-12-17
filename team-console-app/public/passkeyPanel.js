// Passkey sign-in inside Workplane (signinMethod 'passkey'): "Your passkeys" in the profile, and, for Admins, who can
// sign in and their sign-in links in Manage team. The sign-in page itself is signIn.js.
import * as ui from './components.js';
import { PASSKEY, explainPasskey, passkeysSupported, registerPasskey, withRecentSignIn } from './passkeys.js';

const { el } = ui;
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** One line for progress and one for problems, both read out. */
function messages() {
  const status = el('p', { class: 'tc-muted-sm tc-passkey-msg', role: 'status' });
  const problem = el('p', { class: 'tc-passkey-msg is-error', role: 'alert' });
  return {
    nodes: [status, problem],
    say(text) { problem.textContent = ''; status.textContent = text; },
    fail(text) { status.textContent = ''; problem.textContent = text; }
  };
}

/**
 * Runs a change that needs a recent sign-in. Says so while the browser asks for the passkey, and afterwards `going` again.
 * Throws what the change throws; a problem with the confirmation itself comes with `.confirming`.
 */
async function confirmed(act, msg, going) {
  let confirming = false;
  try {
    return await withRecentSignIn(act, (on) => {
      confirming = on;
      msg.say(on ? 'First confirm it’s you: follow the steps your browser shows…' : going);
    });
  } catch (err) {
    throw Object.assign(err, { confirming });
  }
}

/** Profile → Your passkeys. `api` is the app's; `signedOut()` runs when this browser's own passkey is gone. */
export function passkeySection({ api, signedOut }) {
  const msg = messages();
  const list = el('ul', { class: 'tc-passkey-list' });
  const hint = ui.notice({ tone: 'warning', title: 'Add a second passkey', text: 'With only one, losing that device means asking an Admin for a new sign-in link.' });
  hint.hidden = true;
  const add = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Add a passkey' });
  let max = 10;
  let rows = [];

  async function load() {
    const data = await api('/api/me/passkeys');
    max = data.max;
    rows = data.passkeys;
    draw();
  }

  function draw() {
    hint.hidden = rows.filter((p) => p.worksHere).length !== 1;
    add.disabled = rows.length >= max;
    list.replaceChildren(...rows.map(row));
  }

  function row(passkey) {
    const about = [`Added ${day(passkey.createdAt)}`, `last used ${day(passkey.lastUsedAt)}`, ...(passkey.worksHere ? [] : ['made at an address this Workplane no longer has, so it doesn’t work any more'])].join(' · ');
    const only = passkey.worksHere && rows.filter((p) => p.worksHere).length === 1;
    const rename = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Rename', 'aria-label': `Rename ${passkey.name}` });
    const remove = ui.confirmButton({
      text: 'Remove',
      confirmText: passkey.current ? 'Click again: signs you out' : 'Click again to remove',
      ariaLabel: only ? `Remove ${passkey.name}: it’s your only passkey, so add another one first` : `Remove ${passkey.name}`,
      disabled: only,
      onConfirm: () => removeOne(passkey)
    });
    const item = el('li', { class: 'tc-list-box' }, [
      el('div', { class: 'tc-passkey-name' }, [el('strong', { text: passkey.name }), passkey.current ? el('span', { class: 'tc-tag tc-tag-quiet', text: 'Used here' }) : null]),
      el('span', { class: 'tc-muted-sm', text: about }),
      el('div', { class: 'tc-btn-group tc-member-actions' }, [rename, remove])
    ]);
    rename.addEventListener('click', () => item.replaceChildren(renameForm(passkey)));
    return item;
  }

  function renameForm(passkey) {
    const input = el('input', { type: 'text', class: 'tc-input', value: passkey.name, maxlength: 60, 'aria-label': `New name for ${passkey.name}` });
    const form = el('form', { class: 'tc-invite-form', novalidate: true }, [input, ui.actionRow({ start: [
      el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Save' }),
      el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel', onClick: () => finish() })
    ] })]);
    const finish = () => {
      draw();
      list.children[rows.indexOf(passkey)]?.querySelector('button')?.focus();
    };
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { name } = await api(`/api/me/passkeys/${encodeURIComponent(passkey.id)}`, { method: 'PATCH', body: JSON.stringify({ name: input.value }) });
        passkey.name = name;
        msg.say(`Renamed to “${name}”.`);
        finish();
      } catch (err) {
        msg.fail(err.message);
      }
    });
    setTimeout(() => { input.focus(); input.select(); }, 0);
    return form;
  }

  async function removeOne(passkey) {
    const going = `Removing “${passkey.name}”…`;
    msg.say(going);
    try {
      const done = await confirmed(() => api(`/api/me/passkeys/${encodeURIComponent(passkey.id)}`, { method: 'DELETE' }), msg, going);
      if (done.signedOut) { signedOut(); return; }
      await load();
      msg.say(`Removed “${passkey.name}”. You’re signed out in your other browsers within 30 seconds.`);
      add.focus();
    } catch (err) {
      msg.fail(err.confirming ? `Nothing was removed. ${explainPasskey(err)}` : err.message);
    }
  }

  add.addEventListener('click', async () => {
    if (!passkeysSupported()) {
      msg.fail('This browser can’t use passkeys. Open Workplane in a current version of Chrome, Edge, Firefox or Safari.');
      return;
    }
    const going = 'Follow the steps your browser shows. For another device, choose a phone or a security key there.';
    add.disabled = true;
    msg.say(going);
    try {
      await confirmed(() => registerPasskey(), msg, going);
      await load();
      msg.say('Passkey added.');
    } catch (err) {
      msg.fail(explainPasskey(err, { creating: !err.confirming }));
    } finally {
      add.disabled = rows.length >= max;
      add.focus();
    }
  });

  list.append(el('li', {}, [ui.skeletonList({ rows: 1 })]));
  load().catch((err) => { list.replaceChildren(); msg.fail(err.message); });
  return [el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `You sign in with a ${PASSKEY}.` }), hint, list, ...msg.nodes, el('div', { class: 'tc-btn-group' }, [add])];
}

/**
 * Manage team, for Admins: how someone signs in, a one-time sign-in link, and Reset sign-in. `links` (a Map kept by the
 * drawer) holds the links made since it opened, because the list is redrawn. Returns { line, buttons, box } for a row.
 */
export function signInControls({ api, email, name, status, links, changed }) {
  const msg = messages();
  const passkeys = status?.passkeys || 0;
  const waiting = status?.inviteExpiresAt;
  const line = el('div', {
    class: 'tc-muted-sm',
    text: [passkeys ? plural(passkeys, 'passkey') : 'No passkey yet', waiting ? `sign-in link works until ${day(waiting)}` : ''].filter(Boolean).join(' · ')
  });

  function linkNotice(link) {
    const lines = [
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `Send it to ${name} yourself: Workplane sends no email, and shows it only once. Whoever opens it first becomes ${name} here, so send it to them directly. It works once, until ${day(link.expiresAt)}.` }),
      ui.copyField(link.url, { ariaLabel: `Copy the sign-in link for ${name}` })
    ];
    if (link.inTeam === false) lines.push(el('p', { class: 'tc-passkey-msg', text: `${email} isn’t in this team yet, so the link alone gives them no access. Add them to the team too.` }));
    if (link.inTeam === null) lines.push(el('p', { class: 'tc-passkey-msg', text: `IBM Cloud didn’t answer, so Workplane can’t say whether ${email} is in this team. The link alone gives no access.` }));
    return ui.notice({ title: `Sign-in link for ${name}`, children: lines });
  }
  const box = el('div', { class: 'tc-signin-box' }, [links.has(email) ? linkNotice(links.get(email)) : null, ...msg.nodes]);

  const create = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: waiting ? 'New sign-in link' : 'Sign-in link', 'aria-label': `${waiting ? 'New sign-in link' : 'Sign-in link'} for ${name}` });
  create.addEventListener('click', async () => {
    const going = 'Creating the link…';
    create.disabled = true;
    msg.say(going);
    try {
      const link = await confirmed(() => api('/api/team/sign-in-link', { method: 'POST', body: JSON.stringify({ email }) }), msg, going);
      links.set(email, link);
      await changed(passkeys ? `Sign-in link ready. The passkeys ${name} already has keep working.` : 'Sign-in link ready.', email);
    } catch (err) {
      msg.fail(err.confirming ? explainPasskey(err) : err.message);
      create.disabled = false;
      create.focus();
    }
  });

  const reset = passkeys || waiting
    ? ui.confirmButton({
      text: 'Reset sign-in',
      confirmText: 'Click again to reset',
      ariaLabel: `Reset sign-in for ${name}: removes their passkeys and signs them out`,
      onConfirm: async () => {
        const going = 'Resetting…';
        msg.say(going);
        try {
          const done = await confirmed(() => api('/api/team/reset-sign-in', { method: 'POST', body: JSON.stringify({ email }) }), msg, going);
          links.delete(email);
          const keys = done.agentKeys ? ` ${plural(done.agentKeys, 'agent key')} of theirs still work${done.agentKeys === 1 ? 's' : ''}: revoke ${done.agentKeys === 1 ? 'it' : 'them'} in Work with AI → Access if you need to.` : '';
          await changed(`Reset sign-in for ${name}: ${plural(done.removed, 'passkey')} removed, signed out within 30 seconds. Create a new sign-in link when they need to get in again.${keys}`, email);
        } catch (err) {
          msg.fail(err.confirming ? `Nothing was changed. ${explainPasskey(err)}` : err.message);
        }
      }
    })
    : null;
  return { line, buttons: [create, reset].filter(Boolean), box, say: msg.say };
}
