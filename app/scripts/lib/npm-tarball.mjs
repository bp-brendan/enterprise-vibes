// Minimal npm tarball reader using only node: built-ins (no bundler, no tar dependency).
// Used by the one-off Carbon vendoring scripts; never imported by the running app.
import fs from 'node:fs/promises';
import zlib from 'node:zlib';

const REGISTRY = 'https://registry.npmjs.org';

/** Fetches `<name>@<version>` from the public npm registry and returns the .tgz bytes. */
export async function fetchTarball(name, version) {
  const metaRes = await fetch(`${REGISTRY}/${name.replace('/', '%2F')}/${encodeURIComponent(version)}`);
  if (!metaRes.ok) throw new Error(`npm registry lookup failed for ${name}@${version}: ${metaRes.status}`);
  const meta = await metaRes.json();
  const url = meta?.dist?.tarball;
  if (!url) throw new Error(`No tarball URL for ${name}@${version}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Tarball download failed for ${name}@${version}: ${res.status}`);
  return { bytes: Buffer.from(await res.arrayBuffer()), version: meta.version, license: meta.license, url };
}

/** Loads a tarball from a local .tgz path, or downloads it when `source` is a `name@version` spec. */
export async function loadTarball(source) {
  if (/\.(tgz|tar\.gz)$/.test(source)) {
    return { bytes: await fs.readFile(source), url: source };
  }
  const at = source.lastIndexOf('@');
  if (at <= 0) throw new Error(`Expected name@version or a .tgz path, got ${source}`);
  return fetchTarball(source.slice(0, at), source.slice(at + 1));
}

function readString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul === -1 ? slice.length : nul).toString('utf8');
}

/**
 * Parses a gzipped ustar archive. Returns Map(path -> Buffer) for regular files accepted by `filter`.
 * Paths have the leading "package/" stripped.
 */
export function readTarEntries(tgzBytes, filter = () => true) {
  const tar = zlib.gunzipSync(tgzBytes);
  const out = new Map();
  let offset = 0;
  let longName = null;
  let paxPath = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    let name = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    if (prefix) name = `${prefix}/${name}`;
    const size = Number.parseInt(readString(header, 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    const dataStart = offset + 512;
    const data = tar.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === 'L') {
      longName = readString(data, 0, data.length);
      continue;
    }
    if (type === 'x') {
      const m = data.toString('utf8').match(/\d+ path=([^\n]*)\n/);
      paxPath = m ? m[1] : null;
      continue;
    }
    if (longName) name = longName;
    if (paxPath) name = paxPath;
    longName = null;
    paxPath = null;
    if (type !== '0' && type !== '\0') continue;
    const rel = name.replace(/^package\//, '');
    if (filter(rel)) out.set(rel, Buffer.from(data));
  }
  return out;
}
