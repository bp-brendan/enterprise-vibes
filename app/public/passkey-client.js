// Passkeys in the browser, for the sign-in page (passkey.js) and the studio (studio.js): the WebAuthn calls with JSON on
// both sides, the requests around them, and what to tell people when the browser says no. Nothing is kept here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Passkeys = api;
})(typeof self !== 'undefined' ? self : this, () => {
  function toBytes(text) {
    const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }

  function toText(buffer) {
    let raw = '';
    for (const byte of new Uint8Array(buffer)) raw += String.fromCharCode(byte);
    return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  const withBytes = (list) => (list || []).map((c) => ({ ...c, id: toBytes(c.id) }));

  function supported() {
    return typeof window !== 'undefined' && window.isSecureContext && typeof window.PublicKeyCredential === 'function' && Boolean(navigator.credentials?.create);
  }

  async function create(options) {
    const made = await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: toBytes(options.challenge),
        user: { ...options.user, id: toBytes(options.user.id) },
        excludeCredentials: withBytes(options.excludeCredentials)
      }
    });
    return {
      id: made.id,
      rawId: toText(made.rawId),
      type: made.type,
      response: {
        clientDataJSON: toText(made.response.clientDataJSON),
        attestationObject: toText(made.response.attestationObject),
        transports: made.response.getTransports ? made.response.getTransports() : []
      },
      clientExtensionResults: { credProps: made.getClientExtensionResults().credProps }
    };
  }

  async function get(options) {
    const got = await navigator.credentials.get({
      publicKey: { ...options, challenge: toBytes(options.challenge), allowCredentials: withBytes(options.allowCredentials) }
    });
    return {
      id: got.id,
      rawId: toText(got.rawId),
      type: got.type,
      response: {
        clientDataJSON: toText(got.response.clientDataJSON),
        authenticatorData: toText(got.response.authenticatorData),
        signature: toText(got.response.signature),
        userHandle: got.response.userHandle ? toText(got.response.userHandle) : null
      }
    };
  }

  /** POST to /api/auth/passkey/<action>. Throws an Error with the server's plain message and `code`. */
  async function post(action, body = {}) {
    let res;
    let data = {};
    try {
      res = await fetch(`/api/auth/passkey/${action}`, {
        method: 'POST',
        credentials: 'same-origin', // pragma: allowlist secret
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body)
      });
    } catch {
      throw new Error("Couldn't reach the studio. Check your connection and try again.");
    }
    try {
      data = await res.json();
    } catch {
      // Code Engine's own error page while the studio wakes up
    }
    if (res.ok) return data;
    const err = new Error(data.error || (res.status >= 500 ? 'The studio is waking up after being idle. Try again in a few seconds.' : `The request didn't work (code ${res.status}).`));
    err.status = res.status;
    err.code = data.code;
    err.data = data;
    throw err;
  }

  /** Creates and saves a passkey. `proof`: { launch } or { invite }, or {} for the owner who just signed in. */
  async function register(proof = {}) {
    const { options } = await post('register/start', proof);
    const credential = await create(options);
    return post('register/finish', { ...proof, credential, name: deviceName() });
  }

  /** Signs in. `site`: { h, ret } when hosted tools asked for it. */
  async function signIn(site) {
    const { options } = await post('signin/start', site ? { site } : {});
    return post('signin/finish', { credential: await get(options) });
  }

  /** A first name for a new passkey, such as "Chrome on Mac". People can change it. */
  function deviceName(agent = navigator.userAgent) {
    const browser = [[/Edg/, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']].find(([re]) => re.test(agent));
    const system = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Mac OS X|Macintosh/, 'Mac'], [/Windows/, 'Windows'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux']].find(([re]) => re.test(agent));
    return [browser?.[1], system?.[1]].filter(Boolean).join(' on ') || 'Passkey';
  }

  /** Plain words for what went wrong; `creating` says which of the two prompts it was. */
  function explain(err, { creating = false, link = false } = {}) {
    switch (err?.name) {
      case 'NotAllowedError':
      case 'AbortError':
        return creating
          ? `No passkey was created: the prompt was closed or timed out.${link ? ' Your link still works.' : ''} Please try again.`
          : "You're not signed in: the prompt was closed or timed out, or this device has no passkey for this studio. If your passkey is on your phone or a security key, choose that in the prompt.";
      case 'InvalidStateError':
        return 'This device already has a passkey for this studio. Sign in with it, or use another device.';
      case 'SecurityError':
        return "Passkeys don't work at this address. Open the studio at its usual address and try again.";
      case 'NotSupportedError':
      case 'ConstraintError':
        return "This device can't create the kind of passkey this studio needs. Set up a screen lock (Face ID, Touch ID or a PIN) first, or use another device or a security key.";
      default:
        return err?.message || 'Something went wrong. Please try again.';
    }
  }

  return { supported, register, signIn, post, deviceName, explain };
});
