// Passkeys in the browser, for the sign-in page (signIn.js) and Workplane (app.js): the WebAuthn calls with JSON on both
// sides, the requests around them, and what to tell people when the browser says no. Nothing is kept here.

export const PASSKEY = 'passkey (Face ID, Touch ID, security key or device PIN)';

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

export function passkeysSupported() {
  return window.isSecureContext && typeof window.PublicKeyCredential === 'function' && Boolean(navigator.credentials?.create);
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

/** POST to /auth/passkey/<action>. Throws an Error with the server's plain message and `code`. */
export async function postPasskey(action, body = {}) {
  let res;
  try {
    res = await fetch(`/auth/passkey/${action}`, {
      method: 'POST',
      credentials: 'same-origin', // pragma: allowlist secret
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error('Couldn’t reach Workplane. Check your connection and try again.');
  }
  // Not JSON: Code Engine's own error page while Workplane wakes up.
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  throw Object.assign(new Error(data.error || (res.status >= 500 ? 'Workplane is waking up after being idle. Try again in a few seconds.' : `The request didn’t work (code ${res.status}).`)), { status: res.status, code: data.code || '' });
}

/** Creates and saves a passkey. `proof`: { launch, email } or { invite }, or {} for someone who just signed in. */
export async function registerPasskey(proof = {}) {
  const { options } = await postPasskey('register/start', proof);
  const credential = await create(options);
  return postPasskey('register/finish', { ...proof, credential, name: deviceName() });
}

/** Signs in and returns { next }. `back`: the page to go on to. `confirm`: it has to be the person signed in here. */
export async function signInWithPasskey({ back = '', confirm = false } = {}) {
  const { options } = await postPasskey('signin/start', { ...(back ? { return: back } : {}), ...(confirm ? { confirm: true } : {}) });
  return postPasskey('signin/finish', { credential: await get(options) });
}

/**
 * Some changes need a passkey used in the last 10 minutes: when it's older, asks for one and goes on. `confirming(true)`
 * runs before the browser's prompt, and `confirming(false)` after it.
 */
export async function withRecentSignIn(act, confirming = () => {}) {
  try {
    return await act();
  } catch (err) {
    if (err.code !== 'confirm') throw err;
    confirming(true);
    await signInWithPasskey({ confirm: true });
    confirming(false);
    return act();
  }
}

/** A first name for a new passkey, such as "Chrome on Mac". People can change it. */
export function deviceName(agent = navigator.userAgent) {
  const browser = [[/Edg/, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']].find(([re]) => re.test(agent));
  const system = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Mac OS X|Macintosh/, 'Mac'], [/Windows/, 'Windows'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux']].find(([re]) => re.test(agent));
  return [browser?.[1], system?.[1]].filter(Boolean).join(' on ') || 'Passkey';
}

/** Plain words for what went wrong; `creating` says which of the two prompts it was. */
export function explainPasskey(err, { creating = false, link = false } = {}) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'AbortError':
      return creating
        ? `No passkey was created: the prompt was closed or timed out.${link ? ' Your link still works.' : ''} Please try again.`
        : 'That didn’t work: the prompt was closed or timed out, or this device has no passkey for this Workplane. If your passkey is on your phone or a security key, choose that in the prompt.';
    case 'InvalidStateError':
      return 'This device already has a passkey for this Workplane. Sign in with it, or use another device.';
    case 'SecurityError':
      return 'Passkeys don’t work at this address. Open Workplane at its usual address and try again.';
    case 'NotSupportedError':
    case 'ConstraintError':
      return 'This device can’t create the kind of passkey Workplane needs. Set up a screen lock (Face ID, Touch ID or a PIN) first, or use another device or a security key.';
    default:
      return err?.message || 'Something went wrong. Please try again.';
  }
}
