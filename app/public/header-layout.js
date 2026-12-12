// Studio header layout: pure functions, shared by studio.js (browser) and the unit tests (Node).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HeaderLayout = api;
})(typeof self !== 'undefined' ? self : this, () => {
  const sum = (list) => list.reduce((total, n) => total + (Number(n) || 0), 0);

  // Items are in priority order, highest first (leftmost). Returns the ids that don't fit in `available` px,
  // always taken from the end, so the lowest-priority items go into ⋮ first.
  function overflowItems(items, available) {
    const kept = [...items];
    const overflow = [];
    while (kept.length && sum(kept.map((i) => i.width)) > available) overflow.unshift(kept.pop().id);
    return overflow;
  }

  // The rule: every label drops at once (all items become square icons) before any item moves into ⋮.
  // Items give `full` (icon and label) and `compact` (square icon) widths.
  function planActions(items, available) {
    if (sum(items.map((i) => i.full)) <= available) return { compact: false, overflow: [] };
    return { compact: true, overflow: overflowItems(items.map((i) => ({ id: i.id, width: i.compact })), available) };
  }

  // The stored drag order wins; ids it doesn't know (new actions) go back to their default position.
  function mergeOrder(saved, defaults) {
    const known = new Set(defaults);
    const order = Array.isArray(saved) ? [...new Set(saved.map(String))].filter((id) => known.has(id)) : [];
    defaults.forEach((id, index) => {
      if (!order.includes(id)) order.splice(Math.min(index, order.length), 0, id);
    });
    return order;
  }

  return { overflowItems, planActions, mergeOrder };
});
