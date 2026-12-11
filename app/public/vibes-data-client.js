/*
 * Enterprise Vibes Clubhouse — Vibes Data browser client (zero dependencies).
 * Load it with a RELATIVE path so it works at the site root and under share / preview links:
 *   <script src="_data/client.js"></script>       (from a page at the site root)
 *   <script src="../_data/client.js"></script>    (from a page one folder down)
 * It finds the API next to itself, so calls always go to the same origin and the same /s/<token>/ prefix.
 *
 *   const me = await vibesData.me();                        // { signedIn, email, role }
 *   const page = await vibesData.list('tasks', { limit: 20 });  // { items, bookmark }
 *   const more = await vibesData.list('tasks', { bookmark: page.bookmark });
 *   const open = await vibesData.list('tasks', { where: { status: 'open' }, sort: '_updated', order: 'desc' });
 *   const item = await vibesData.create('tasks', { title: 'Ship it', status: 'open' });
 *   await vibesData.update('tasks', item._id, { status: 'done' });   // merge; null removes a field
 *   await vibesData.get('tasks', item._id);
 *   await vibesData.remove('tasks', item._id);
 *   vibesData.signIn();  vibesData.signOut();
 *
 * Errors are thrown as Error objects with .status (401 sign in, 403 not allowed, 404, 409 changed by someone
 * else, 413 too large, 429 slow down) and a readable .message.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var base = (function () {
    var src = script && script.src ? script.src : '';
    var idx = src.lastIndexOf('/_data/client.js');
    if (idx !== -1) return src.slice(0, idx) + '/_data/';
    return new URL('_data/', window.location.href).href;
  })();
  // Sign-in lives at the site root (/_auth/...), also for pages opened through a share link.
  var authBase = new URL('/_auth/', base).href;

  function collectionPath(collection) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(String(collection))) {
      throw new Error('Collection names use lowercase letters, digits and hyphens, starting with a letter.');
    }
    return base + encodeURIComponent(collection);
  }

  function request(method, url, body) {
    // referrerPolicy 'same-origin': shared pages are served with Referrer-Policy: no-referrer, under which
    // browsers send `Origin: null` on POST/PATCH/DELETE; the server's same-site check needs the real origin.
    var init = { method: method, credentials: 'same-origin', referrerPolicy: 'same-origin', headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error((data && typeof data.error === 'string' && data.error) || ('Request failed (' + res.status + ')'));
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function listQuery(opts) {
    var o = opts || {};
    if (o.where && typeof o.where === 'object' && Object.keys(o.where).length > 0) return null;
    var qs = new URLSearchParams();
    if (o.sort) qs.set('sort', o.sort);
    if (o.order) qs.set('order', o.order);
    if (o.limit) qs.set('limit', String(o.limit));
    if (o.bookmark) qs.set('bookmark', o.bookmark);
    var s = qs.toString();
    return s ? '?' + s : '';
  }

  var api = {
    base: base,
    me: function () {
      return request('GET', base + 'me');
    },
    list: function (collection, opts) {
      var url = collectionPath(collection);
      var qs = listQuery(opts);
      if (qs === null) {
        var o = opts || {};
        return request('POST', url + '/_query', { where: o.where, sort: o.sort, order: o.order, limit: o.limit, bookmark: o.bookmark });
      }
      return request('GET', url + qs);
    },
    get: function (collection, id) {
      return request('GET', collectionPath(collection) + '/' + encodeURIComponent(id));
    },
    create: function (collection, fields) {
      return request('POST', collectionPath(collection), fields || {});
    },
    update: function (collection, id, fields) {
      return request('PATCH', collectionPath(collection) + '/' + encodeURIComponent(id), fields || {});
    },
    remove: function (collection, id) {
      return request('DELETE', collectionPath(collection) + '/' + encodeURIComponent(id));
    },
    signIn: function (returnPath) {
      var ret = returnPath || (window.location.pathname + window.location.search);
      window.top.location.href = authBase + 'login?return=' + encodeURIComponent(ret);
    },
    signOut: function () {
      return request('POST', authBase + 'logout', {}).then(function () {
        window.location.reload();
      });
    }
  };
  api['delete'] = api.remove;
  window.vibesData = api;
})();
