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

export function logError(context, err) {
  try {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: context,
        error: err?.message || String(err),
        status: err?.statusCode,
        stack: err?.stack ? String(err.stack).split('\n').slice(0, 6).join(' | ') : undefined
      })
    );
  } catch {
    // never throw from logging
  }
}
