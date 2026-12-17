// The passkey page: signing in, and creating a passkey with a launch link (the owner) or an invite link (a colleague).
// A link's secret comes after the "#", is taken out of the address at once and stays in this page's memory only.
(() => {
  const $ = (id) => document.getElementById(id);
  const els = { title: $('pkTitle'), text: $('pkText'), btn: $('pkBtn'), next: $('pkNext'), more: $('pkMore'), status: $('pkStatus'), error: $('pkError'), wait: $('pkWait'), help: $('pkHelp') };
  const PASSKEY = 'passkey (Face ID, Touch ID, security key or device PIN)';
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
    document.title = `${title} — Enterprise Vibes Clubhouse`;
    els.title.textContent = title;
    els.text.textContent = text;
    els.btn.textContent = button;
    els.btn.classList.toggle('hidden', !button);
    els.next.classList.add('hidden');
    els.more.classList.add('hidden');
    say('');
  }
  function offer(el, label, href) {
    el.textContent = label;
    el.href = href;
    el.classList.remove('hidden');
  }

  els.btn.addEventListener('click', async () => {
    if (!onPress || els.btn.disabled) return;
    els.btn.disabled = true;
    say('Follow the steps your browser shows…');
    try {
      await onPress();
    } finally {
      els.btn.disabled = false;
    }
  });

  function signInPage() {
    const query = new URLSearchParams(location.search);
    const site = query.get('for') === 'site' ? { h: query.get('h') || '', ret: query.get('return') || '/' } : null;
    if (site) show('Sign in to open this tool', `Use the ${PASSKEY} you created with your invite link. If you're the studio's owner, use your own.`, { button: 'Sign in with a passkey' });
    else show('Sign in to your studio', `Use your ${PASSKEY}. Only the studio's owner can get in.`, { button: 'Sign in with a passkey' });
    onPress = async () => {
      try {
        const done = await Passkeys.signIn(site);
        say('Signed in. Opening…');
        location.replace(done.next);
      } catch (err) {
        fail(Passkeys.explain(err));
        if (err.code === 'not_owner' && err.data?.toolsUrl) offer(els.next, 'Open your tools', err.data.toolsUrl);
      }
    };
  }

  async function linkPage(proof) {
    els.wait.classList.add('hidden');
    els.help.classList.add('hidden');
    show('Create your passkey', 'Checking your link…');
    onPress = null;
    let link;
    try {
      link = await Passkeys.post('link', proof);
    } catch (err) {
      show("This link can't be used", '');
      fail(err.message);
      els.help.classList.remove('hidden');
      offer(els.next, 'Go to sign-in', '/auth/login');
      return;
    }
    const forOwner = link.for === 'launch';
    const again = link.hasPasskey ? ` The passkeys you already have keep working.${forOwner ? ' If you lost a device, remove its passkey in your studio afterwards.' : ''}` : '';
    show('Create your passkey', forOwner
      ? `This link makes you the owner of this studio${link.email ? ` (${link.email})` : ''}. Create a ${PASSKEY}: you sign in with it from now on, without a password.${again}`
      : `You're invited as ${link.email}. Create a ${PASSKEY}: you sign in with it to use the tools, without a password.${again}`, { button: 'Create passkey' });
    onPress = async () => {
      let done;
      try {
        done = await Passkeys.register(proof);
      } catch (err) {
        fail(Passkeys.explain(err, { creating: true, link: true }));
        if (['launch_used', 'invite_gone', 'already_here'].includes(err.code) || err.name === 'InvalidStateError') offer(els.more, 'Go to sign-in', '/auth/login');
        return;
      }
      if (done.role === 'owner') {
        show("You're signed in", 'Your passkey is ready. Add one on a second device too, such as your phone or a security key: then you can still get in if you lose this one.');
        offer(els.next, 'Open your studio', '/studio');
        offer(els.more, 'Add another device', '/studio#passkeys');
        els.title.focus();
      } else if (done.next) {
        show('Your passkey is ready', 'Opening your tools…');
        offer(els.next, 'Open your tools', done.next);
        location.assign(done.next);
      } else {
        show('Your passkey is ready', 'Open the tool link you were sent and sign in there with this passkey.');
        els.title.focus();
      }
    };
  }

  /** Problems worth saying before anyone presses the button. */
  async function checkPlace(proof) {
    const stop = (title, text) => {
      show(title, text);
      onPress = null;
    };
    if (!Passkeys.supported()) {
      stop("This browser can't use passkeys", `You need a ${PASSKEY} to continue. Update this browser, or open this ${proof ? 'link' : 'page'} in a current version of Chrome, Edge, Firefox or Safari.`);
      return false;
    }
    let status;
    try {
      const res = await fetch('/api/auth/status', { headers: { Accept: 'application/json' } });
      status = await res.json();
      if (!res.ok) {
        fail(status.error || '');
        return true;
      }
    } catch {
      return true; // only hints: signing in says what is wrong
    }
    const here = status.passkeys || {};
    if (here.origin && here.origin !== location.origin) {
      stop('Open the studio at its own address', `Passkeys for this studio only work at ${here.origin}.`);
      // A link keeps working there: its secret goes along after the "#".
      offer(els.next, 'Open it there', `${here.origin}${location.pathname}${proof ? `#${new URLSearchParams(proof)}` : location.search}`);
      return false;
    }
    if (here.supportedHere === false) {
      stop("Passkeys can't be used here", 'Passkeys need a secure address (https), or http://localhost when you run the studio on your own computer.');
      return false;
    }
    if (!proof && here.state === 'none') say('This studio has no passkey yet. If it is yours, open its launch link first (see below).');
    if (!proof && here.state === 'moved') fail("This studio's address has changed, so passkeys made at the old address don't work here. If it is yours, get a new launch link (see below) and create a new one.");
    return true;
  }

  async function start() {
    const secret = new URLSearchParams(location.hash.slice(1));
    const proof = secret.has('launch') ? { launch: secret.get('launch') } : secret.has('invite') ? { invite: secret.get('invite') } : null;
    if (proof) history.replaceState(null, '', location.pathname);
    if (!proof) signInPage();
    if ((await checkPlace(proof)) && proof) await linkPage(proof);
  }

  window.addEventListener('hashchange', () => {
    if (/^#(launch|invite)=/.test(location.hash)) start();
  });
  start();
})();
