// The AI token allowance in plain words: pure, shared by studio.js and the tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TokenMeter = api;
})(typeof self !== 'undefined' ? self : this, () => {
  const num = (n) => Math.max(0, Number(n) || 0);

  /** What's left, never rounded to a misleading 100% (some is used) or 0% (some remains). */
  function leftText(used, limit) {
    if (used <= 0) return '100%';
    if (used >= limit) return '0%';
    const pct = 100 - (used / limit) * 100;
    return pct < 1 ? 'under 1%' : `${Math.min(99, Math.round(pct))}%`;
  }

  /** The studio counts use per calendar month in UTC, so it starts again at midnight UTC on the 1st. */
  function resetDate(month, now = new Date()) {
    const m = /^(\d{4})-(\d{2})$/.exec(month || '');
    return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]), 1)) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  }

  /** `blocked`: watsonx.ai itself says the account's allowance is used up, whatever this studio counted. */
  function describe({ used, limit, month, blocked = false, now } = {}) {
    const cap = num(limit) || 300000;
    const spent = num(used);
    const usedUp = blocked || spent >= cap;
    const ratio = spent / cap;
    const tone = usedUp || ratio >= 0.95 ? 'red' : ratio >= 0.7 ? 'yellow' : 'green';
    return {
      tone,
      usedUp,
      left: usedUp ? '0%' : leftText(spent, cap),
      status: usedUp ? 'Used up' : tone === 'red' ? 'Almost used up' : tone === 'yellow' ? 'Running low' : 'Plenty left',
      numbers: `${spent.toLocaleString('en-US')} of ${cap.toLocaleString('en-US')} used this month`,
      resets: resetDate(month, now).toISOString().slice(0, 10)
    };
  }

  return { describe };
});
