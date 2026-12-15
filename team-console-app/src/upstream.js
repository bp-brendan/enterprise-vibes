// Upstream (IBM Cloud) failure details. Kept out of errors.js, which is a shared da-kit file CI checks is unedited.
import { httpError, publicErrorInfo } from './errors.js';
import { friendlyIbmError } from './platformLimits.js';

/* ---------- Upstream (IBM Cloud) failures ---------- */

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
  const err = httpError(statusCode, message || `${upstream.service} request failed (${upstream.status}).`, { expose });
  err.upstream = upstream;
  // An IBM Cloud limit (Lite plan already used, quota, rate limit…): plain words for everyone, from one helper.
  const friendly = friendlyIbmError({ status: upstream.status, text: bodyText, service: upstream.service });
  if (friendly) err.friendly = friendly;
  return err;
}

/** Copy upstream details from a caught error onto the error that replaces it. */
export function keepUpstream(err, cause) {
  if (cause?.upstream && err && !err.upstream) err.upstream = cause.upstream;
  if (cause?.friendly && err && !err.friendly) err.friendly = cause.friendly;
  return err;
}

/** The quiet message members get when an upstream call fails; Admins get the full message and `upstream`. */
export const MEMBER_UPSTREAM_MESSAGE = 'IBM Cloud didn’t answer as expected. Try again in a minute; if it keeps happening, tell an Admin.';

/**
 * The JSON body for an error: Admins see upstream status and IBM IDs, members a quiet message. A known IBM Cloud limit
 * (`err.friendly`) gives everyone its plain message and `limit` code instead.
 */
export function errorPayload(err, { admin = false } = {}) {
  const info = publicErrorInfo(err);
  if (err?.friendly?.message) {
    const status = info.status >= 500 ? 502 : info.status;
    return { status, body: { error: err.friendly.message, limit: err.friendly.code, ...(admin && err.upstream ? { upstream: { ...err.upstream } } : {}) } };
  }
  if (!err?.upstream) return { status: info.status, body: { error: info.message } };
  if (admin) return { status: info.status, body: { error: info.message, upstream: { ...err.upstream } } };
  return { status: info.status, body: { error: MEMBER_UPSTREAM_MESSAGE } };
}
