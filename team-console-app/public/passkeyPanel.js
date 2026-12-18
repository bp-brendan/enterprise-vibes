// Passkey sign-in inside Workplane (signinMethod 'passkey'): "Your passkeys" in the profile, and, for Admins, who can
// sign in and their invite links in Manage team. The sign-in page itself is signIn.js.
import * as ui from './components.js';
import { PASSKEY, explainPasskey, passkeysSupported, registerPasskey, withRecentSignIn } from './passkeys.js';

const { el } = ui;
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const persons = (n) => (n === 1 ? '1 person' : `${n} people`);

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

const moment = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const eventText = (n) => {
  const who = n.byName && n.byName !== n.by ? `${n.byName} (${n.by})` : n.by;
  return n.kind === 'reset' ? `${who} reset your sign-in on ${moment(n.at)}.` : `A passkey was added through ${who}’s invite link on ${moment(n.at)}.`;
};
const UNEXPECTED = 'If you didn’t expect this, remove passkeys you don’t know and tell another Admin.';

/** What an Admin did to this person's sign-in, at the top of the page until they say they've seen it. Null without any. */
export function signInNotice({ notices = [], review, seen }) {
  if (!notices.length) return null;
  return el('section', { class: 'tc-broadcast is-warning', 'aria-label': 'Your sign-in changed' }, [
    el('span', { class: 'tc-broadcast-tag', text: 'Your sign-in' }),
    el('div', { class: 'tc-broadcast-body' }, [
      ...notices.slice(0, 3).map((n) => el('p', { class: 'tc-broadcast-text', text: eventText(n) })),
      notices.length > 3 ? el('p', { class: 'tc-broadcast-text', text: `And ${notices.length - 3} more, in your profile.` }) : null,
      el('span', { class: 'tc-broadcast-meta', text: UNEXPECTED })
    ]),
    el('div', { class: 'tc-broadcast-actions' }, [
      el('button', { type: 'button', class: 'tc-broadcast-btn', text: 'Review passkeys', onClick: review }),
      el('button', { type: 'button', class: 'tc-broadcast-btn', text: 'Got it', 'aria-label': 'Got it: don’t show this here again', onClick: seen })
    ])
  ]);
}

/**
 * For Admins, at the top of Home until it's settled in Manage team (`check(email)`): someone lost the Admin role, and people
 * who got in through their invite links still get in. `former`: [{ email, people }]. Null without any.
 */
export function formerAdminNotice({ former = [], check }) {
  if (!former.length) return null;
  const [{ email, people }, ...more] = former;
  return el('section', { class: 'tc-broadcast is-warning', 'aria-label': 'Someone isn’t an Admin any more' }, [
    el('span', { class: 'tc-broadcast-tag', text: 'Team' }),
    el('div', { class: 'tc-broadcast-body' }, [
      el('p', { class: 'tc-broadcast-text', text: `${email} isn’t an Admin any more. ${people === 1 ? '1 person' : `${people} people`} got in through their invite links, and it could have been them who opened those.` }),
      el('span', { class: 'tc-broadcast-meta', text: `Nobody’s sign-in was changed. Choose whose to reset in Manage team.${more.length ? ` It also lists ${plural(more.length, 'other former Admin')}.` : ''}` })
    ]),
    el('div', { class: 'tc-broadcast-actions' }, [el('button', { type: 'button', class: 'tc-broadcast-btn', text: 'Check them', onClick: () => check(email) })])
  ]);
}

/** Profile → Your passkeys. `api` is the app's; `signedOut()` runs when this browser's own passkey is gone. */
export function passkeySection({ api, signedOut }) {
  const msg = messages();
  const list = el('ul', { class: 'tc-passkey-list' });
  const hint = ui.notice({ tone: 'warning', title: 'Add a second passkey', text: 'With only one, losing that device means asking an Admin to reset your sign-in.' });
  hint.hidden = true;
  const add = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Add a passkey' });
  const events = el('div', { hidden: true });
  let max = 10;
  let rows = [];

  async function load() {
    const data = await api('/api/me/passkeys');
    max = data.max;
    rows = data.passkeys;
    const changes = data.notices || [];
    events.hidden = !changes.length;
    events.replaceChildren(...(changes.length ? [
      el('strong', { class: 'tc-notice-title', text: 'What Admins changed' }),
      el('ul', { class: 'tc-passkey-events' }, changes.map((n) => el('li', { class: 'tc-muted-sm', text: eventText(n) }))),
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: UNEXPECTED })
    ] : []));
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
      msg.say(`Removed “${passkey.name}”. You’re signed out in your other browsers within 30 seconds.${done.links ? ` ${plural(done.links, 'invite link')} you made with it no longer work${done.links === 1 ? 's' : ''}.` : ''}`);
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
  return [el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `You sign in with a ${PASSKEY}.` }), hint, list, ...msg.nodes, el('div', { class: 'tc-btn-group' }, [add]), events];
}

/**
 * Manage team, for Admins: how someone signs in, a one-time invite link for whoever has no passkey, and Reset sign-in for
 * whoever has one (a link never adds a passkey next to someone's own). `links` (a Map kept by the
 * drawer) holds the links made since it opened, because the list is redrawn. Returns { line, buttons, box } for a row.
 */
export function signInControls({ api, email, name, status, links, changed }) {
  const msg = messages();
  const passkeys = status?.passkeys || 0;
  const waiting = status?.inviteExpiresAt;
  const line = el('div', {
    class: 'tc-muted-sm',
    text: [passkeys ? plural(passkeys, 'passkey') : 'No passkey yet', waiting ? `invite link works until ${day(waiting)}` : ''].filter(Boolean).join(' · ')
  });

  function linkNotice(link) {
    const lines = [
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `Send it to ${name} yourself: Workplane sends no email, and shows it only once. Whoever opens it first becomes ${name} here, so send it to them directly. It works once, until ${day(link.expiresAt)}.` }),
      ui.copyField(link.url, { ariaLabel: `Copy the invite link for ${name}` })
    ];
    if (link.inTeam === false) lines.push(el('p', { class: 'tc-passkey-msg', text: `${email} isn’t in this team yet. The link only works once they are: add them, and if IBM Cloud emails them an invitation, they accept that first.` }));
    if (link.inTeam === null) lines.push(el('p', { class: 'tc-passkey-msg', text: `IBM Cloud didn’t answer, so Workplane can’t say whether ${email} is in this team. The link only works once they are.` }));
    return ui.notice({ title: `Invite link for ${name}`, children: lines });
  }
  const from = status?.invitedBy;
  const by = from?.name || from?.email;
  // Somewhere back along the way in is someone who isn't an Admin any more: the nearest one, or one further back (`via`).
  const why = !passkeys || !from || (from.admin && !from.via) ? ''
    : from.vouched ? (from.admin ? `${by} vouched for them, but their way in also goes back to ${from.via}, who` : `They were vouched for by ${by}, who`)
      : `They got in through an invite link from ${by}, ${from.admin ? `whose own way in goes back to ${from.via}, who` : 'who'}`;
  const doubt = why
    ? el('p', { class: 'tc-passkey-msg', text: `${why} isn’t an Admin any more. If you’re not sure ${from.vouched ? `it’s really ${name}` : `it was ${name} who opened it`}, use Reset sign-in.` })
    : null;
  const asking = el('div', { hidden: true });
  const box = el('div', { class: 'tc-signin-box' }, [doubt, links.has(email) && !passkeys ? linkNotice(links.get(email)) : null, asking, ...msg.nodes]);

  const create = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: waiting ? 'New invite link' : 'Invite link', 'aria-label': `${waiting ? 'New invite link' : 'Invite link'} for ${name}` });
  create.addEventListener('click', async () => {
    const going = 'Creating the link…';
    create.disabled = true;
    msg.say(going);
    try {
      const link = await confirmed(() => api('/api/team/sign-in-link', { method: 'POST', body: JSON.stringify({ email }) }), msg, going);
      links.set(email, link);
      await changed('Invite link ready.', email);
    } catch (err) {
      msg.fail(err.confirming ? explainPasskey(err) : err.message);
      create.disabled = false;
      create.focus();
    }
  });

  const reset = passkeys || waiting
    ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs tc-btn-danger', text: 'Reset sign-in', 'aria-label': `Reset sign-in for ${name}`, 'aria-expanded': 'false' })
    : null;

  /** Asks first, next to the row: what goes, and whether their agents' keys go too (they do, unless the Admin unticks it). */
  function askReset() {
    const keys = el('input', { type: 'checkbox', checked: true });
    const go = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm tc-btn-danger', text: 'Reset sign-in' });
    const cancel = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel' });
    const close = () => {
      asking.hidden = true;
      asking.replaceChildren();
      reset.setAttribute('aria-expanded', 'false');
      reset.focus();
    };
    cancel.addEventListener('click', close);
    asking.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    go.addEventListener('click', async () => {
      const going = 'Resetting…';
      go.disabled = true;
      msg.say(going);
      try {
        const done = await confirmed(() => api('/api/team/reset-sign-in', { method: 'POST', body: JSON.stringify({ email, keepAgentKeys: !keys.checked }) }), msg, going);
        links.delete(email);
        const gone = [plural(done.removed, 'passkey'), ...(done.revoked ? [plural(done.revoked, 'agent key')] : [])].join(' and ');
        const left = done.agentKeys ? ` ${plural(done.agentKeys, 'agent key')} of theirs still work${done.agentKeys === 1 ? 's' : ''}: revoke ${done.agentKeys === 1 ? 'it' : 'them'} in Work with AI → Access if you need to.` : '';
        await changed(`Reset sign-in for ${name}: ${gone} removed, signed out within 30 seconds. Create an invite link when they need to get in again.${left}`, email);
      } catch (err) {
        msg.fail(err.confirming ? `Nothing was changed. ${explainPasskey(err)}` : err.message);
        go.disabled = false;
        go.focus();
      }
    });
    asking.replaceChildren(ui.notice({
      tone: 'warning',
      title: `Reset sign-in for ${name}?`,
      text: `${passkeys ? `Removes their ${plural(passkeys, 'passkey')}, signs them out everywhere and` : 'Their invite link stops working. This also'} ends the invite links they made. They stay in the team, and see that you did this when they’re back. To get in again they need a new invite link.`,
      children: [el('label', { class: 'tc-check' }, [keys, el('span', { text: 'Also revoke their agent keys' })]), el('div', { class: 'tc-btn-group' }, [go, cancel])]
    }));
    asking.hidden = false;
    reset.setAttribute('aria-expanded', 'true');
    msg.say('');
    go.focus();
  }
  reset?.addEventListener('click', () => (asking.hidden ? askReset() : asking.querySelector('button + button')?.click()));
  return { line, buttons: [passkeys ? null : create, reset].filter(Boolean), box, say: msg.say };
}

/**
 * Manage team: before someone stops being an Admin or leaves the team, the people who got in through their invite links.
 * Whoever opens a link becomes the person it's for, so each of them is reset unless the Admin unticks them. `people`:
 * [{ email, name, by, vouched }]; `action`: 'remove', 'demote', or 'check' when they lost the role already. `send(body)` makes the change; `done(answer)` and `cancel()` close this.
 */
export function inviterPanel({ name, action, people, send, done, cancel }) {
  const msg = messages();
  const rows = people.map((p) => ({ ...p, box: el('input', { type: 'checkbox', checked: true }) }));
  const doing = {
    remove: { title: `Remove ${name} from the team?`, go: 'Remove', going: 'Removing…' },
    demote: { title: `Make ${name} a user?`, go: 'Make user', going: 'Changing the role…' },
    check: { title: `${name} isn’t an Admin any more`, go: 'Reset sign-in', going: 'Resetting…' }
  }[action];
  // data-autofocus: from Home this opens together with the drawer, which goes there once it can take focus.
  const go = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm tc-btn-danger', text: doing.go, 'data-autofocus': '1' });
  const back = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: action === 'check' ? 'Not now' : 'Cancel', onClick: cancel });
  go.addEventListener('click', async () => {
    go.disabled = true;
    msg.say(doing.going);
    try {
      await done(await confirmed(() => send({ keepSignIn: rows.filter((r) => !r.box.checked).map((r) => r.email) }), msg, doing.going));
    } catch (err) {
      msg.fail(err.confirming ? `Nothing was changed. ${explainPasskey(err)}` : err.message);
      go.disabled = false;
      go.focus();
    }
  });
  const panel = ui.notice({
    tone: 'warning',
    title: doing.title,
    text: `${people.length === 1 ? 'Someone' : `${people.length} people`} got in through ${name}’s invite links. Whoever opens a link first becomes the person it’s for, and that could have been ${name}. Untick only people you know opened theirs themselves.`,
    children: [
      el('fieldset', { class: 'tc-invited' }, [
        el('legend', { class: 'tc-muted-sm', text: action === 'check' ? 'Reset sign-in for' : 'Also reset sign-in for' }),
        ...rows.map((r) => el('label', { class: 'tc-check' }, [r.box, el('span', {}, [
          el('strong', { text: r.name }),
          el('span', { class: 'tc-muted-sm', text: [r.name === r.email ? '' : r.email, r.by ? `${r.vouched ? 'vouched for' : 'invited'} by ${r.by}` : ''].filter(Boolean).map((t) => ` · ${t}`).join('') })
        ])]))
      ]),
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'This removes their passkeys and agent keys and signs them out. They stay in the team and need a new invite link.' }),
      el('div', { class: 'tc-btn-group' }, [go, back]),
      ...msg.nodes
    ]
  });
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } });
  return { panel, focus: () => go.focus() };
}

/**
 * Manage team → Sign-in, for Admins: everyone who may get in (the access groups and admin_emails), and how far they are:
 * 'enrolled' (has a passkey), 'invited' (an invite link waits) or 'none'. Not enrolled first, then waiting, then the
 * rest, each by name. `team`: GET /api/team. Returns [{ email, name, role, state, passkeys, lastUsedAt, inviteExpiresAt, self }].
 */
export function accessPeople(team, selfEmail = '') {
  const status = new Map((team?.signIn || []).map((p) => [p.email, p]));
  const people = new Map();
  for (const m of team?.members || []) {
    const email = String(m.email || '').toLowerCase();
    if (!email || m.pending || !ui.isEmail(email)) continue;
    people.set(email, { email, name: m.name || email, role: m.role === 'admin' ? 'admin' : 'user' });
  }
  for (const raw of team?.signInAdmins || []) {
    const email = String(raw || '').toLowerCase();
    if (email && !people.has(email)) people.set(email, { email, name: email, role: 'admin' });
  }
  const order = { none: 0, invited: 1, enrolled: 2 };
  return [...people.values()].map((p) => {
    const s = status.get(p.email) || {};
    const passkeys = s.passkeys || 0;
    const state = passkeys ? 'enrolled' : s.inviteExpiresAt ? 'invited' : 'none';
    return { ...p, state, passkeys, lastUsedAt: s.lastUsedAt || null, inviteExpiresAt: s.inviteExpiresAt || null, self: p.email === String(selfEmail).toLowerCase() };
  }).sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
}

/** One line about someone's sign-in, for the Sign-in list. */
export function accessLine(p) {
  if (p.state === 'enrolled') return `${plural(p.passkeys, 'passkey')}${p.lastUsedAt ? ` · last used ${day(p.lastUsedAt)}` : ''}`;
  if (p.state === 'invited') return `Invite link waiting, works until ${day(p.inviteExpiresAt)}`;
  return 'Not enrolled: no passkey and no invite link';
}

const STATE_TAG = { enrolled: ['tc-tag-green', 'Has a passkey'], invited: ['tc-tag-blue', 'Invite waiting'], none: ['tc-tag-gray', 'Not enrolled'] };

/** The text "Copy all invite links" copies: one person a line, name, address and link. */
export function inviteLinksText(links, people = []) {
  const nameOf = (email) => people.find((p) => p.email === email)?.name;
  return links.map((l) => `${nameOf(l.email) && nameOf(l.email) !== l.email ? `${nameOf(l.email)} <${l.email}>` : l.email}: ${l.url}`).join('\n');
}

/**
 * Manage team → Sign-in. `rowFor(email, name)`: the same controls as in People (signInControls: invite link, Reset
 * sign-in). `refresh()`: loads the team again and redraws. `links`: the drawer's Map of links made since it opened.
 */
export function signInAccessPanel({ api, team, selfEmail, links, rowFor, refresh, filter = '' }) {
  const people = accessPeople(team, selfEmail);
  const counts = { enrolled: 0, invited: 0, none: 0 };
  for (const p of people) counts[p.state] += 1;
  const waiting = people.filter((p) => !p.self && p.state !== 'enrolled');
  const msg = messages();
  const bulkBox = el('div', { class: 'tc-signin-box' });

  const summary = el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `${persons(people.length)} can sign in: ${counts.enrolled} with a passkey, ${counts.invited} with an invite link waiting, ${counts.none} not enrolled.` });

  /** After the links are made: all of them in one box with one copy button, until the drawer closes. */
  function showAll(made, failed) {
    const text = inviteLinksText(made, people);
    bulkBox.replaceChildren(ui.notice({
      title: made.length === 1 ? '1 invite link ready' : `${made.length} invite links ready`,
      children: [
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Send each person their own link yourself: Workplane sends no email and shows these only until you close this panel. Whoever opens a link first becomes that person here. Each works once, for 7 days.' }),
        ...(made.length ? [ui.copyField(text, { wrap: true, ariaLabel: 'Copy all invite links' }), el('div', { class: 'tc-btn-group' }, [ui.copyButton({ text, label: 'Copy all invite links', ariaLabel: 'Copy all invite links', className: 'tc-btn-subtle tc-btn-sm' })])] : []),
        ...failed.map((f) => el('p', { class: 'tc-passkey-msg is-error', text: `${f.email}: ${f.error}` }))
      ]
    }));
  }

  let bulk = null;
  if (waiting.length) {
    bulk = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: `Create invite links for everyone without a passkey (${waiting.length})`, 'aria-expanded': 'false' });
    bulk.addEventListener('click', () => {
      if (bulk.getAttribute('aria-expanded') === 'true') return;
      const replacing = waiting.filter((p) => p.state === 'invited').length;
      const go = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: `Create ${plural(waiting.length, 'link')}` });
      const cancel = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel' });
      const close = () => {
        bulkBox.replaceChildren();
        bulk.setAttribute('aria-expanded', 'false');
        bulk.focus();
      };
      cancel.addEventListener('click', close);
      bulkBox.onkeydown = (e) => { if (e.key === 'Escape' && bulk.getAttribute('aria-expanded') === 'true') { e.preventDefault(); e.stopPropagation(); close(); } };
      go.addEventListener('click', async () => {
        const going = 'Creating the links…';
        go.disabled = true;
        msg.say(going);
        try {
          const done = await confirmed(() => api('/api/team/sign-in-links', { method: 'POST', body: JSON.stringify({ emails: waiting.map((p) => p.email) }) }), msg, going);
          for (const link of done.links) links.set(link.email, link);
          msg.say(`${plural(done.links.length, 'invite link')} ready.${done.failed.length ? ` ${done.failed.length} couldn’t be made.` : ''}`);
          bulk.setAttribute('aria-expanded', 'false');
          await refresh({ made: done.links, failed: done.failed });
        } catch (err) {
          msg.fail(err.confirming ? `Nothing was changed. ${explainPasskey(err)}` : err.message);
          go.disabled = false;
          go.focus();
        }
      });
      bulkBox.replaceChildren(ui.notice({
        title: `Create invite links for ${persons(waiting.length)}?`,
        text: `Each gets a new one-time link that works for 7 days.${replacing ? ` ${replacing === 1 ? 'The link already waiting for 1 person stops' : `Links already waiting for ${replacing} people stop`} working: Workplane never keeps a link to show it again.` : ''}`,
        children: [el('div', { class: 'tc-btn-group' }, [go, cancel])]
      }));
      bulk.setAttribute('aria-expanded', 'true');
      go.focus();
    });
  }

  const q = String(filter || '').trim().toLowerCase();
  const shown = q ? people.filter((p) => `${p.name} ${p.email} ${p.role} ${STATE_TAG[p.state][1]}`.toLowerCase().includes(q)) : people;
  const list = el('ul', { class: 'tc-access-list', 'aria-label': 'Who can sign in' }, shown.map((p) => {
    const controls = p.self ? null : rowFor(p.email, p.name);
    const [tone, label] = STATE_TAG[p.state];
    return el('li', { class: 'tc-list-box tc-access-row', 'data-access-email': p.email }, [
      el('div', { class: 'tc-member-head' }, [
        el('div', { class: 'tc-access-who' }, [
          el('strong', { class: 'tc-member-name', title: p.email, text: p.self ? `${p.name} (you)` : p.name }),
          el('span', { class: 'tc-muted-sm tc-member-email-text', title: p.email, text: p.email })
        ]),
        el('div', { class: 'tc-tag-group' }, [
          el('span', { class: `tc-tag ${tone}`, text: label }),
          el('span', { class: 'tc-tag tc-tag-quiet', text: p.role === 'admin' ? 'Admin' : 'User' })
        ])
      ]),
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: accessLine(p) }),
      controls ? el('div', { class: 'tc-btn-group tc-member-actions' }, controls.buttons) : el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Your own passkeys are in your profile.' }),
      controls?.box || null
    ]);
  }));
  return {
    element: el('div', { class: 'tc-access' }, [
      summary,
      bulk ? el('div', { class: 'tc-btn-group' }, [bulk]) : null,
      bulkBox,
      ...msg.nodes,
      shown.length ? list : ui.emptyState({ compact: true, title: 'Nobody matches', text: 'Try another name, address or status.' })
    ]),
    showAll
  };
}
