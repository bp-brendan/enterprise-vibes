// Managed by da-kit v0.1.0. Change it in the da-kit repo and run bin/sync-into.mjs; don't edit here.
/**
 * HTTP-aware errors. Only errors created here (statusCode < 500, or expose === true)
 * may have their message shown to clients; everything else becomes a generic 500.
 */
export function httpError(statusCode, message, { expose } = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (expose !== undefined) err.expose = expose;
  return err;
}

export function isExposable(err) {
  if (!err) return false;
  if (err.expose === true) return true;
  return Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode < 500;
}

export function publicErrorInfo(err) {
  if (isExposable(err)) {
    return { status: err.statusCode || 400, message: err.message || 'Request failed' };
  }
  return { status: 500, message: 'Internal server error' };
}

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
  return err;
}

/** Copy upstream details from a caught error onto the error that replaces it. */
export function keepUpstream(err, cause) {
  if (cause?.upstream && err && !err.upstream) err.upstream = cause.upstream;
  return err;
}

/** The quiet message members get when an upstream call fails; Admins get the full message and `upstream`. */
export const MEMBER_UPSTREAM_MESSAGE = 'IBM Cloud didn’t answer as expected. Try again in a minute; if it keeps happening, tell an Admin.';

/** The JSON body for an error: Admins see upstream status and IBM IDs, members a quiet message. */
export function errorPayload(err, { admin = false } = {}) {
  const info = publicErrorInfo(err);
  if (!err?.upstream) return { status: info.status, body: { error: info.message } };
  if (admin) return { status: info.status, body: { error: info.message, upstream: { ...err.upstream } } };
  return { status: info.status, body: { error: MEMBER_UPSTREAM_MESSAGE } };
}

export function logError(context, err) {
  try {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: context,
        error: err?.message || String(err),
        status: err?.statusCode,
        upstream: err?.upstream,
        stack: err?.stack ? String(err.stack).split('\n').slice(0, 6).join(' | ') : undefined
      })
    );
  } catch {
    // never throw from logging
  }
}
