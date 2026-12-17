// Tells the studio which page its preview shows. The server adds this to pages in the owner's preview frame only: never to
// the public site, to share links, or to the files themselves. It answers the frame around it, with the page's path.
(() => {
  const me = document.currentScript;
  const page = me?.dataset.page;
  me?.remove();
  if (!page || window.parent === window) return;
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.data?.type !== 'ev-studio-hello' || typeof e.data.id !== 'string') return;
    e.source.postMessage({ type: 'ev-preview-page', id: e.data.id, page }, e.origin);
  }, true);
})();
