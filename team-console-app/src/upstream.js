// Upstream (IBM Cloud) failure details. Kept out of errors.js, which is a shared da-kit file CI checks is unedited.
import { httpError, publicErrorInfo } from './errors.js';
import { friendlyIbmError } from './platformLimits.js';

/* ---------- Upstream (IBM Cloud) failures ---------- */

const EMAIL_RE = /[^\s@"'<>(),;:]+(?:@|%(?:25)*40)[^\s@"'<>(),;:]+\.[a-z]{2,}/gi;

/**
 * Words from an IBM Cloud answer, on one line: a JSON body (or a message with JSON inside) gives its `message`, markup
 * and JSON never come through. '' when there are no words.
 */
export function plainText(value, max = 200) {
  let text = typeof value === 'string' ? value : '';
  for (let i = 0; i < 3 && /[{[]\s*["{[]/.test(text); i += 1) {
    const at = text.search(/[{[]\s*["{[]/);
    const before = text.slice(0, at).replace(/[\s:,;-]+$/, '');
    let inner = '';
    try {
      const body = JSON.parse(text.slice(at, Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')) + 1));
      const pick = Array.isArray(body) ? body[0] : body;
      inner = [pick?.errors?.[0]?.message, pick?.message, pick?.error_description, pick?.error, pick?.description].find((v) => typeof v === 'string') || '';
    } catch {
      inner = text.match(/"(?:message|error_description|description)"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1].replace(/\\(.)/g, '$1') || '';
    }
    text = inner || before;
  }
  // IBM's words can repeat an input back, such as the owner's email: people's addresses never reach the team this way.
  return text.replace(/<[^>]*>/g, ' ').replace(EMAIL_RE, '(email address)').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** What to do about an IBM Cloud answer, by its status. */
function nextStep(status) {
  if (status === 401 || status === 403) return 'Ask an Admin to check Workplane’s access in IBM Cloud, then try again.';
  if (status === 404) return 'Refresh the page: it may have been removed in IBM Cloud.';
  if (status === 400 || status === 422) return 'Check what you entered, then try again.';
  if (status === 409) return 'Refresh the page to see where it is now.';
  return 'Try again in a minute.';
}

/** One plain sentence for a failed IBM Cloud call, and what to do next. */
export function plainUpstreamMessage(service, status) {
  const name = service || 'IBM Cloud';
  const what =
    status === 401 || status === 403 ? `${name} didn’t let Workplane do this.`
      : status === 404 ? `${name} couldn’t find this.`
        : status === 400 || status === 422 ? `${name} didn’t accept the request.`
          : status === 409 ? `${name} says this is already done or under way.`
            : `${name} didn’t answer as expected.`;
  return `${what} ${nextStep(status)}`;
}

/** An error's message fit to show: no JSON or HTTP status in it, and it says what to do next. */
export function shownMessage(err, message = err?.message) {
  const status = err?.upstream?.status || 0;
  const text = String(message || '');
  if (!text || text === 'Internal server error' || /[{[]\s*"/.test(text)) return plainUpstreamMessage(err?.upstream?.service, status);
  return /\s\(\d{3}\)[.:]?$/.test(text) ? `${text.replace(/\s\(\d{3}\)[.:]?$/, '')}. ${nextStep(status)}` : text;
}

const TRANSACTION_HEADERS = ['x-global-transaction-id', 'transaction-id', 'ibm-cloud-transaction-id', 'x-transaction-id'];
const REQUEST_HEADERS = ['x-request-id', 'x-correlation-id', 'request-id'];
const ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const cleanId = (v) => (typeof v === 'string' && ID_RE.test(v.trim()) ? v.trim() : '');

/**
 * What an IBM Cloud service said when a call failed: its HTTP status and the IDs IBM support asks for
 * (transaction ID, request ID), from the response headers or the JSON error body (`trace`, `transaction_id`).
 */
export function upstreamDetails(service, res, bodyText = '') {
  const header = (names) => {
    for (const n of names) {
      const v = cleanId(res?.headers?.get?.(n) || '');
      if (v) return v;
    }
    return '';
  };
  let body = null;
  try {
    body = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    body = null;
  }
  return {
    service: String(service || 'IBM Cloud'),
    status: Number.isInteger(res?.status) ? res.status : 0,
    transactionId: header(TRANSACTION_HEADERS) || cleanId(body?.trace) || cleanId(body?.transaction_id) || cleanId(body?.transactionId) || '',
    requestId: header(REQUEST_HEADERS) || cleanId(body?.request_id) || cleanId(body?.requestId) || ''
  };
}

/**
 * An error for a failed upstream call that keeps the upstream status and IDs on `err.upstream`. The client gets
 * `statusCode` (502 unless given; 4xx from the upstream can be passed through); Admins also see `upstream`.
 */
export function upstreamError(service, res, { message, bodyText = '', statusCode = 502, expose = true } = {}) {
  const upstream = upstreamDetails(service, res, bodyText);
  const err = httpError(statusCode, message || plainUpstreamMessage(upstream.service, upstream.status), { expose });
  err.upstream = upstream;
  // IBM Cloud's own words, for an Admin's Details (never JSON, and never in the message itself).
  const said = plainText(bodyText);
  if (said) err.ibmSaid = said;
  // An IBM Cloud limit (Lite plan already used, quota, rate limit…): plain words for everyone, from one helper.
  const friendly = friendlyIbmError({ status: upstream.status, text: bodyText, service: upstream.service });
  if (friendly) err.friendly = friendly;
  return err;
}

/** Copy upstream details from a caught error onto the error that replaces it. */
export function keepUpstream(err, cause) {
  if (cause?.upstream && err && !err.upstream) err.upstream = cause.upstream;
  if (cause?.ibmSaid && err && !err.ibmSaid) err.ibmSaid = cause.ibmSaid;
  if (cause?.friendly && err && !err.friendly) err.friendly = cause.friendly;
  return err;
}

/** The quiet message members get when an upstream call fails; Admins get the full message and `upstream`. */
export const MEMBER_UPSTREAM_MESSAGE = 'IBM Cloud didn’t answer as expected. Try again in a minute; if it keeps happening, tell an Admin.';

/**
 * The JSON body for an error: Admins see upstream status and IBM IDs, members a quiet message. A known IBM Cloud limit
 * (`err.friendly`) gives everyone its plain message and `limit` code instead. Never raw JSON: `error` is one plain
 * sentence and what to do, the transaction ID (everyone) and the upstream status and IBM's words (Admins) sit beside it.
 */
export function errorPayload(err, { admin = false } = {}) {
  const info = publicErrorInfo(err);
  const ids = err?.upstream?.transactionId ? { transactionId: err.upstream.transactionId } : {};
  const upstream = admin && err?.upstream ? { upstream: { ...err.upstream, ...(err.ibmSaid ? { said: err.ibmSaid } : {}) } } : {};
  if (err?.friendly?.message) {
    const status = info.status >= 500 ? 502 : info.status;
    return { status, body: { error: err.friendly.message, limit: err.friendly.code, ...ids, ...upstream } };
  }
  if (!err?.upstream) return { status: info.status, body: { error: info.message } };
  const status = info.status === 500 ? 502 : info.status;
  if (admin) return { status, body: { error: shownMessage(err, info.message), ...ids, ...upstream } };
  return { status, body: { error: MEMBER_UPSTREAM_MESSAGE, ...ids } };
}
