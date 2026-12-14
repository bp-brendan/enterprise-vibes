import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

/**
 * URL previews for custom apps and shortcuts: an Admin pastes an https link and Teamspace reads the page's <head> for
 * a name, a description, an icon and a theme colour.
 *
 * The fetch is the risky part (server-side request forgery), so: https on port 443 only, no credentials in the URL,
 * every hostname resolved and refused if any address is private, loopback, link-local, CGNAT, multicast, reserved or a
 * cloud metadata address (IPv4 and IPv6, including mapped and NAT64 forms); the connection is pinned to the checked
 * address, so DNS can't change between the check and the connect; redirects are followed by hand (at most 3) and each
 * hop is checked again; 5 s for the whole preview; at most 512 KB read, stopping at </head>; no cookies, no auth.
 *
 * Icons: PNG, ICO or WebP only (SVG is refused rather than sanitized), checked by magic bytes, PNGs over the cap are
 * scaled down to 64 px, and the result must fit in 32 KB.
 */

export const LIMITS = { timeoutMs: 5000, maxBytes: 512 * 1024, maxRedirects: 3, iconBytes: 32 * 1024, iconFetchBytes: 256 * 1024, iconPx: 64 };
const UA = 'Teamspace-LinkPreview/1.0';

/** A preview error with an Admin-facing message; `blocked` errors are refused before any connection. */
export class PreviewError extends Error {
  constructor(message, { blocked = false } = {}) {
    super(message);
    this.blocked = blocked;
  }
}

function v4ToInt(ip) {
  return ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
].map(([base, bits]) => [v4ToInt(base), bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0]);

/** Expand an IPv6 address to 8 16-bit groups (handles :: and a trailing dotted IPv4). */
function v6Groups(ip) {
  let s = ip.toLowerCase().split('%')[0];
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = v4ToInt(v4[1]);
    s = s.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = s.includes('::') ? s.split('::') : [s, null];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = tail === null ? [] : Array(8 - h.length - t.length).fill('0');
  return [...h, ...fill, ...t].map((g) => parseInt(g || '0', 16));
}

/** True when an IP literal must never be fetched: anything that isn't a public unicast address. */
export function isBlockedAddress(ip) {
  const kind = net.isIP(String(ip || ''));
  if (kind === 4) {
    const n = v4ToInt(ip);
    return n === 0xffffffff || V4_BLOCKED.some(([base, mask]) => (n & mask) >>> 0 === base);
  }
  if (kind !== 6) return true;
  const g = v6Groups(ip);
  const embeddedV4 = (hi, lo) => `${g[hi] >> 8}.${g[hi] & 255}.${g[lo] >> 8}.${g[lo] & 255}`;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isBlockedAddress(embeddedV4(6, 7)); // ::ffff:a.b.c.d, ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return isBlockedAddress(embeddedV4(6, 7)); // NAT64 64:ff9b::/96 (and /48)
  if (g[0] === 0x2002) return isBlockedAddress(embeddedV4(1, 2)); // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true; // documentation
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local (incl. fd00:ec2::254 metadata)
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // discard 100::/64
  return false;
}

/** Check a URL before any network use: https, port 443, no credentials, a hostname that isn't obviously internal. */
export function checkPreviewUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    throw new PreviewError('Paste a full https:// link.', { blocked: true });
  }
  if (u.protocol !== 'https:') throw new PreviewError('Only https:// links can be previewed.', { blocked: true });
  if (u.username || u.password) throw new PreviewError('Links with a user name or password can’t be previewed.', { blocked: true });
  if (u.port && u.port !== '443') throw new PreviewError('Only links on the standard https port can be previewed.', { blocked: true });
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(host) && isBlockedAddress(host)) throw new PreviewError('That address is private, so it can’t be previewed.', { blocked: true });
  if (!net.isIP(host) && (!host.includes('.') || /(?:^|\.)(?:localhost|local|internal|localdomain|home\.arpa)$/.test(host) || host === 'metadata.google.internal')) {
    throw new PreviewError('That address is private, so it can’t be previewed.', { blocked: true });
  }
  u.hash = '';
  return u;
}

/** Resolve every address for a hostname and refuse if any of them is private (a mixed answer is a rebinding trick). */
export async function resolvePublic(host, lookupAll = (h) => dns.promises.lookup(h, { all: true, verbatim: true })) {
  const bare = host.replace(/^\[|\]$/g, '');
  if (net.isIP(bare)) {
    if (isBlockedAddress(bare)) throw new PreviewError('That address is private, so it can’t be previewed.', { blocked: true });
    return { address: bare, family: net.isIP(bare) };
  }
  let addrs;
  try {
    addrs = await lookupAll(bare);
  } catch {
    throw new PreviewError('That site’s name didn’t resolve.');
  }
  if (!Array.isArray(addrs) || !addrs.length) throw new PreviewError('That site’s name didn’t resolve.');
  if (addrs.some((a) => isBlockedAddress(a.address))) throw new PreviewError('That site resolves to a private address, so it can’t be previewed.', { blocked: true });
  return { address: addrs[0].address, family: addrs[0].family || net.isIP(addrs[0].address) };
}

/**
 * One GET over https to a pinned, already-checked address. Resolves { status, headers, body } with at most maxBytes
 * of body (or up to </head> when stopAtHead). No agent pool, no cookies, no credentials.
 */
export function httpsTransport({ url, address, family, signal, maxBytes, stopAtHead = false, accept }) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      protocol: 'https:',
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      servername: net.isIP(url.hostname.replace(/^\[|\]$/g, '')) ? undefined : url.hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      agent: false,
      signal,
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Encoding': 'identity' },
      lookup: (_h, opts, cb) => (opts && opts.all ? cb(null, [{ address, family }]) : cb(null, address, family))
    }, (res) => {
      const chunks = [];
      let size = 0;
      const done = () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) });
      res.on('data', (c) => {
        chunks.push(c);
        size += c.length;
        if (size >= maxBytes || (stopAtHead && /<\/head>|<body[\s>]/i.test(c.toString('latin1')))) {
          res.destroy();
          done();
        }
      });
      res.on('end', done);
      res.on('error', (e) => (size ? done() : reject(e)));
    });
    req.on('error', reject);
    req.end();
  });
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', hellip: '…' };
function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 31 && cp < 0x110000 ? String.fromCodePoint(cp) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
function clean(s, max) {
  const t = decodeEntities(s).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/** "Acme Billing | Sign in" → "Acme Billing": drop the generic half of a title split by | – — · or :. */
export function tidyTitle(title, host = '') {
  let t = clean(title, 120);
  const parts = t.split(/\s+[|–—·•:]\s+|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    const generic = /^(home|welcome|sign ?in|log ?in|login|dashboard|overview|start|index|page)$/i;
    const kept = parts.filter((p) => !generic.test(p));
    const hostWord = host.replace(/^www\./, '').split('.')[0].toLowerCase();
    t = kept.find((p) => hostWord && p.toLowerCase().includes(hostWord)) || kept[0] || parts[0];
  }
  return t.slice(0, 60).trim();
}

/** Name, description, theme colour and icon candidates from an HTML <head>. */
export function parseHead(html, baseUrl) {
  const head = String(html || '').split(/<\/head>|<body[\s>]/i)[0];
  const meta = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = String(a.property || a.name || '').toLowerCase();
    if (key && a.content !== undefined && !(key in meta)) meta[key] = a.content;
  }
  const titleTag = (head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const host = baseUrl.hostname;
  const name = meta['og:site_name'] ? clean(meta['og:site_name'], 60) : tidyTitle(meta['og:title'] || titleTag, host);
  const description = clean(meta['og:description'] || meta.description || meta['twitter:description'] || '', 100);
  const tc = String(meta['theme-color'] || '').trim();
  const themeColor = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(tc) ? tc.toLowerCase() : '';
  const icons = [];
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const rel = String(a.rel || '').toLowerCase().split(/\s+/);
    if (!a.href || !(rel.includes('icon') || rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed'))) continue;
    if (/svg/i.test(a.type || '') || /\.svg(?:[?#]|$)/i.test(a.href)) continue;
    let href;
    try {
      href = new URL(decodeEntities(a.href), baseUrl);
    } catch {
      continue;
    }
    if (href.protocol !== 'https:') continue;
    const px = Math.max(0, ...String(a.sizes || '').split(/\s+/).map((s) => parseInt(s, 10) || 0));
    const apple = rel.some((r) => r.startsWith('apple-touch-icon'));
    // Prefer an icon near 64-192 px: apple-touch icons (180) first, then the biggest sized icon, then any icon.
    icons.push({ url: href.href, score: (apple ? 300 : 0) + (px ? Math.min(px, 192) : 100) });
  }
  icons.sort((x, y) => y.score - x.score);
  const list = [...new Set(icons.map((i) => i.url))];
  list.push(new URL('/favicon.ico', baseUrl).href);
  return { name, description, themeColor, icons: [...new Set(list)].slice(0, 4) };
}

/* ---------- icons ---------- */

export function sniffImage(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png';
  if (buf.length > 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1 && buf.readUInt16LE(4) > 0) return 'image/x-icon';
  if (buf.length > 16 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The largest PNG frame inside an .ico, or null. */
function pngFromIco(buf) {
  const n = buf.readUInt16LE(4);
  let best = null;
  for (let i = 0; i < n && 6 + i * 16 + 16 <= buf.length; i += 1) {
    const e = 6 + i * 16;
    const w = buf[e] || 256;
    const size = buf.readUInt32LE(e + 8);
    const off = buf.readUInt32LE(e + 12);
    if (off + size > buf.length || size < 8) continue;
    const frame = buf.subarray(off, off + size);
    if (sniffImage(frame) === 'image/png' && (!best || w > best.w)) best = { w, frame };
  }
  return best ? Buffer.from(best.frame) : null;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Decode an 8-bit, non-interlaced PNG to RGBA. Returns null for anything else (the icon is then refused if too big). */
export function decodePng(buf) {
  let pos = 8;
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], ct: data[9], il: data[12] };
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!ihdr || ihdr.depth !== 8 || ihdr.il !== 0 || ihdr.w < 1 || ihdr.h < 1 || ihdr.w > 1024 || ihdr.h > 1024) return null;
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ihdr.ct];
  if (!bpp || (ihdr.ct === 3 && !palette)) return null;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (ihdr.w * bpp + 1) * ihdr.h + 1 });
  } catch {
    return null;
  }
  const stride = ihdr.w * bpp;
  if (raw.length < (stride + 1) * ihdr.h) return null;
  const px = Buffer.alloc(stride * ihdr.h);
  for (let y = 0; y < ihdr.h; y += 1) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride);
    const prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= bpp ? out[i - bpp] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (f !== 0) return null;
      out[i] = v & 255;
    }
  }
  const rgba = Buffer.alloc(ihdr.w * ihdr.h * 4);
  for (let i = 0; i < ihdr.w * ihdr.h; i += 1) {
    const s = i * bpp;
    let r;
    let g;
    let b;
    let al = 255;
    if (ihdr.ct === 0) r = g = b = px[s];
    else if (ihdr.ct === 4) [r, g, b, al] = [px[s], px[s], px[s], px[s + 1]];
    else if (ihdr.ct === 2) [r, g, b] = [px[s], px[s + 1], px[s + 2]];
    else if (ihdr.ct === 6) [r, g, b, al] = [px[s], px[s + 1], px[s + 2], px[s + 3]];
    else {
      const k = px[s];
      [r, g, b] = [palette[k * 3] || 0, palette[k * 3 + 1] || 0, palette[k * 3 + 2] || 0];
      al = trns && k < trns.length ? trns[k] : 255;
    }
    rgba.set([r, g, b, al], i * 4);
  }
  return { w: ihdr.w, h: ihdr.h, rgba };
}

/** Box-filter RGBA down to fit size×size (keeping the aspect ratio) and encode a PNG. */
export function resizeToPng({ w, h, rgba }, size = LIMITS.iconPx) {
  const scale = Math.min(1, size / Math.max(w, h));
  const W = Math.max(1, Math.round(w * scale));
  const H = Math.max(1, Math.round(h * scale));
  const rows = [];
  for (let y = 0; y < H; y += 1) {
    const row = Buffer.alloc(1 + W * 4);
    const y0 = Math.floor((y * h) / H);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / H));
    for (let x = 0; x < W; x += 1) {
      const x0 = Math.floor((x * w) / W);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / W));
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * w + xx) * 4;
          const al = rgba[i + 3];
          sum[0] += rgba[i] * al;
          sum[1] += rgba[i + 1] * al;
          sum[2] += rgba[i + 2] * al;
          sum[3] += al;
          n += 1;
        }
      }
      const o = 1 + x * 4;
      if (sum[3]) {
        row[o] = Math.round(sum[0] / sum[3]);
        row[o + 1] = Math.round(sum[1] / sum[3]);
        row[o + 2] = Math.round(sum[2] / sum[3]);
      }
      row[o + 3] = Math.round(sum[3] / n);
    }
    rows.push(row);
  }
  const hdr = Buffer.alloc(13);
  hdr.writeUInt32BE(W, 0);
  hdr.writeUInt32BE(H, 4);
  hdr[8] = 8;
  hdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Validate a fetched icon and bring it under the cap. Returns { type, data } or null. */
export function normalizeIcon(buf) {
  let type = sniffImage(buf);
  if (!type) return null;
  let data = buf;
  if (type === 'image/x-icon' && data.length > LIMITS.iconBytes) {
    const png = pngFromIco(data);
    if (!png) return null;
    [type, data] = ['image/png', png];
  }
  if (type === 'image/png') {
    const img = decodePng(data);
    if (img && (data.length > LIMITS.iconBytes || Math.max(img.w, img.h) > 128)) data = resizeToPng(img);
    else if (!img && data.length > LIMITS.iconBytes) return null;
  }
  if (data.length > LIMITS.iconBytes) return null;
  return { type, data };
}

/* ---------- the previewer ---------- */

/**
 * createUrlPreviewer({ lookupAll, transport }) → { preview(url) }. preview never throws for an unreachable site: it
 * returns { ok: false, reason, hostname } so the UI can fall back to a Carbon icon and the hostname. It throws a
 * PreviewError with `blocked` for links it refuses to fetch at all.
 */
export function createUrlPreviewer({ lookupAll, transport = httpsTransport, limits = {} } = {}) {
  const L = { ...LIMITS, ...limits };

  async function get(url, { signal, maxBytes, stopAtHead, accept }) {
    let current = url;
    for (let hop = 0; hop <= L.maxRedirects; hop += 1) {
      const { address, family } = await resolvePublic(current.hostname, lookupAll);
      const res = await transport({ url: current, address, family, signal, maxBytes, stopAtHead, accept });
      if (res.status >= 300 && res.status < 400 && res.headers?.location) {
        if (hop === L.maxRedirects) throw new PreviewError('That link redirects too many times.');
        let next;
        try {
          next = new URL(String(res.headers.location), current);
        } catch {
          throw new PreviewError('That link redirects somewhere invalid.');
        }
        current = checkPreviewUrl(next.href);
        continue;
      }
      return { ...res, url: current };
    }
    throw new PreviewError('That link redirects too many times.');
  }

  async function preview(raw) {
    const url = checkPreviewUrl(raw);
    const hostname = url.hostname.replace(/^www\./, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), L.timeoutMs);
    const signal = controller.signal;
    try {
      let page;
      try {
        page = await get(url, { signal, maxBytes: L.maxBytes, stopAtHead: true, accept: 'text/html,application/xhtml+xml' });
      } catch (err) {
        if (err instanceof PreviewError && err.blocked) throw err;
        return { ok: false, hostname, reason: signal.aborted ? 'The site took too long to answer.' : err instanceof PreviewError ? err.message : 'The site couldn’t be reached.' };
      }
      const type = String(page.headers?.['content-type'] || '');
      if (page.status >= 400 || (type && !/html/i.test(type))) {
        return { ok: false, hostname, finalUrl: page.url.href, reason: page.status === 401 || page.status === 403 ? 'The page needs a sign-in, so it can’t be read.' : `The page answered ${page.status || 'without HTML'}.` };
      }
      const meta = parseHead(page.body.toString('utf8'), page.url);
      let icon = null;
      for (const href of meta.icons) {
        if (signal.aborted) break;
        try {
          const res = await get(checkPreviewUrl(href), { signal, maxBytes: L.iconFetchBytes, accept: 'image/png,image/x-icon,image/webp,image/*;q=0.5' });
          if (res.status !== 200 || res.body.length >= L.iconFetchBytes) continue;
          icon = normalizeIcon(res.body);
          if (icon) break;
        } catch (err) {
          if (signal.aborted) break;
        }
      }
      // A login wall usually has a generic title; with nothing useful the hostname stands in.
      const name = meta.name || hostname;
      return { ok: true, hostname, finalUrl: page.url.href, name, description: meta.description, themeColor: meta.themeColor, icon };
    } finally {
      clearTimeout(timer);
    }
  }

  return { preview };
}

/** Content id for a stored icon. */
export function iconIdFor(data) {
  return crypto.createHash('sha256').update(data).digest('hex').slice(0, 32);
}
