// The passkey sign-in page (src/signInPage.js): signing in, and creating a passkey with a launch link or an Admin's
// sign-in link. A link's secret comes after the "#", is taken out of the address at once and stays in this page's memory.
import { PASSKEY, explainPasskey, passkeysSupported, postPasskey, registerPasskey, signInWithPasskey } from './passkeys.js';

const $ = (id) => document.getElementById(id);
const els = { title: $('si-title'), text: $('si-text'), choices: $('si-choices'), go: $('si-go'), next: $('si-next'), more: $('si-more'), status: $('si-status'), error: $('si-error'), help: $('si-help') };
const back = new URLSearchParams(window.location.search).get('return') || '';
let onPress = null;

function say(text) {
  els.error.textContent = '';
  els.status.textContent = text;
}
function fail(text) {
  els.status.textContent = '';
  els.error.textContent = text;
}
function show(title, text, { button = '' } = {}) {
  document.title = `${title}: ${document.body.dataset.name}`;
  els.title.textContent = title;
  els.text.textContent = text;
  els.go.textContent = button;
  els.go.hidden = !button;
  els.next.hidden = true;
  els.more.hidden = true;
  els.choices.replaceChildren();
  say('');
}
function offer(el, label, href) {
  el.textContent = label;
  el.href = href;
  el.hidden = false;
}

els.go.addEventListener('click', async () => {
  if (!onPress || els.go.disabled) return;
  els.go.disabled = true;
  try {
    await onPress();
  } finally {
    els.go.disabled = false;
  }
});
const PROMPT = 'Follow the steps your browser shows…';

function signInView() {
  els.help.hidden = false;
  show('Sign in', `Use your ${PASSKEY}.`, { button: 'Sign in with a passkey' });
  onPress = async () => {
    say(PROMPT);
    try {
      const done = await signInWithPasskey({ back });
      say('Signed in. Opening…');
      window.location.replace(done.next);
    } catch (err) {
      fail(explainPasskey(err));
    }
  };
}

/** The Admins a launch link can be for, when admin_emails names several: its holder says which one they are. */
function askWho(emails) {
  const set = document.createElement('fieldset');
  set.className = 'si-choices';
  const legend = document.createElement('legend');
  legend.textContent = 'Who are you?';
  set.append(legend, ...emails.map((email) => {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    Object.assign(radio, { type: 'radio', name: 'who', value: email });
    label.append(radio, email);
    return label;
  }));
  els.choices.replaceChildren(set);
  return () => set.querySelector('input:checked')?.value || '';
}

async function linkView(secret) {
  els.help.hidden = true;
  show('Create your passkey', 'Checking your link…');
  onPress = null;
  let link;
  try {
    link = await postPasskey('link', secret);
  } catch (err) {
    show('This link can’t be used', '');
    fail(err.message);
    els.help.hidden = false;
    offer(els.more, 'Go to sign-in', '/auth/login');
    return;
  }
  const several = link.for === 'launch' && link.choices.length > 1;
  const again = link.hasPasskey ? ' The passkeys you already have keep working. If you lost a device, remove its passkey in your profile afterwards.' : '';
  const intro = link.for !== 'launch'
    ? `This link is for ${link.email}. Create a ${PASSKEY}: you sign in with it from now on, without a password.`
    : several
      ? `This link works once, for one of this Workplane’s Admins. Choose who you are and create a ${PASSKEY}. You then invite the others yourself, in Manage team.`
      : `This link works once and makes you an Admin of this Workplane, as ${link.email}. Create a ${PASSKEY}: you sign in with it from now on, without a password.`;
  show('Create your passkey', `${intro}${again}`, { button: 'Create passkey' });
  const who = several ? askWho(link.choices) : () => link.email;
  onPress = async () => {
    const email = who();
    if (!email) {
      fail('Choose who you are first.');
      els.choices.querySelector('input')?.focus();
      return;
    }
    say(PROMPT);
    let done;
    try {
      done = await registerPasskey(link.for === 'launch' ? { ...secret, email } : secret);
    } catch (err) {
      fail(explainPasskey(err, { creating: true, link: true }));
      if (['launch_used', 'invite_gone', 'already_here'].includes(err.code) || err.name === 'InvalidStateError') offer(els.more, 'Go to sign-in', '/auth/login');
      return;
    }
    if (done.signedIn) {
      show('You’re signed in', 'Your passkey is ready. Add one on a second device too, such as your phone or a security key: then you can still get in if you lose this one.');
      offer(els.next, 'Open Workplane', '/');
      offer(els.more, 'Add another device', '/#passkeys');
    } else if (done.code === 'not_in_team') {
      show('Your passkey is ready', `An Admin still needs to add ${email} to this Workplane’s team in IBM Cloud. Once they have, sign in with this passkey.`);
      offer(els.more, 'Go to sign-in', '/auth/login');
    } else {
      show('Your passkey is ready', 'Workplane can’t check your team membership right now. Sign in with your new passkey in a few minutes.');
      offer(els.more, 'Go to sign-in', '/auth/login');
    }
    els.title.focus();
  };
}

/** Problems worth saying before anyone presses the button. */
async function checkPlace(secret) {
  const stop = (title, text) => {
    show(title, text);
    onPress = null;
    return false;
  };
  if (!passkeysSupported()) return stop('This browser can’t use passkeys', `You need a ${PASSKEY} to continue. Update this browser, or open this ${secret ? 'link' : 'page'} in a current version of Chrome, Edge, Firefox or Safari.`);
  let here;
  try {
    const res = await fetch('/auth/passkey/status', { headers: { Accept: 'application/json' } });
    here = await res.json();
    if (!res.ok) {
      fail(here.error || '');
      return true;
    }
  } catch {
    return true; // only hints: signing in says what is wrong
  }
  if (here.origin && here.origin !== window.location.origin) {
    stop('Open Workplane at its own address', `Passkeys for this Workplane only work at ${here.origin}.`);
    // A link keeps working there: its secret goes along after the "#".
    offer(els.next, 'Open it there', `${here.origin}${window.location.pathname}${secret ? `#${new URLSearchParams(secret)}` : window.location.search}`);
    return false;
  }
  if (!here.supportedHere) return stop('Passkeys can’t be used here', 'Passkeys need a secure address (https), or http://localhost when you run Workplane on your own computer.');
  if (!secret && here.state === 'none') say('Nobody has a passkey here yet. If you’re the Admin, open the launch link first (see below).');
  if (!secret && here.state === 'moved') fail('This Workplane’s address has changed, so passkeys made at the old address don’t work here. If you’re the Admin, get a new launch link (see below). Otherwise, ask an Admin for a new sign-in link.');
  return true;
}

async function start() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const secret = hash.has('launch') ? { launch: hash.get('launch') } : hash.has('invite') ? { invite: hash.get('invite') } : null;
  if (secret) window.history.replaceState(null, '', window.location.pathname);
  else signInView();
  if ((await checkPlace(secret)) && secret) await linkView(secret);
}

window.addEventListener('hashchange', () => {
  if (/^#(launch|invite)=/.test(window.location.hash)) start();
});
start();
