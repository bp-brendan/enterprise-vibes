// Minimal, zero-dependency reader for GitHub source tarballs (.tar.gz): zlib gunzip + a ustar/pax parser.
// Used by the public-repo webhook. It applies the same path rules as ZIP uploads, with one difference:
// a repository always carries files a site doesn't publish (.gitignore, LICENSE, sources), so dotfiles,
// disallowed extensions and anything outside the chosen subfolder are SKIPPED, not fatal. Anything that
// looks hostile (path traversal, absolute paths, backslashes, links or devices in the published folder,
// a corrupt header, too many entries, too many bytes) rejects the whole archive.
import path from 'node:path';
import zlib from 'node:zlib';
import { ALLOWED_EXTENSIONS, MAX_UNCOMPRESSED_BYTES, MAX_ZIP_FILES, sanitizeRelativePath } from './zip.js';

const BLOCK = 512;
// Upper bound on entries examined (published or skipped), so a tarball of tiny files can't burn CPU.
export const MAX_TAR_ENTRIES = 20000;

function tarError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function cString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return (nul === -1 ? slice : slice.subarray(0, nul)).toString('utf8');
}

function parseOctal(buf, start, len) {
  if (buf[start] & 0x80) throw tarError('Tar entry is too large (base-256 size field)');
  const text = cString(buf, start, len).trim();
  if (!text) return 0;
  if (!/^[0-7]+$/.test(text)) throw tarError('Corrupt tar header (size field)');
  return Number.parseInt(text, 8);
}

function checksumOk(header) {
  const stored = cString(header, 148, 8).trim();
  if (!/^[0-7]+$/.test(stored)) return false;
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 0x20 : header[i];
  return sum === Number.parseInt(stored, 8);
}

/** Parses pax extended-header records ("<len> key=value\n"). Only path and linkpath matter here. */
function parsePax(data) {
  const out = {};
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp === -1) break;
    const len = Number.parseInt(data.subarray(i, sp).toString('ascii'), 10);
    if (!Number.isInteger(len) || len <= 0 || i + len > data.length) throw tarError('Corrupt tar pax header');
    const record = data.subarray(sp + 1, i + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

function assertSafeRawPath(raw) {
  if (!raw || raw.includes('\0')) throw tarError('Invalid path in archive');
  if (raw.includes('\\')) throw tarError(`Backslashes are not permitted in path: "${raw}"`);
  if (raw.startsWith('/')) throw tarError(`Absolute paths are not permitted: "${raw}"`);
  if (raw.split('/').some((seg) => seg === '..')) throw tarError(`Path traversal rejected: "${raw}"`);
}

/** Normalizes the optional subfolder ("site", "docs/public"). Throws on anything that isn't a plain relative folder. */
export function normalizeSubfolder(value) {
  const raw = String(value ?? '').trim().replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (!raw || raw === '.') return '';
  if (raw.length > 200 || raw.includes('\\') || raw.startsWith('/')) throw tarError('Subfolder must be a relative folder like "site" or "docs/public".');
  const segs = raw.split('/');
  for (const seg of segs) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(seg) || seg.includes('..')) {
      throw tarError('Subfolder must be a relative folder like "site" or "docs/public" (letters, digits, "_", "-", "."; no dot folders or "..").');
    }
  }
  return segs.join('/');
}

/**
 * Extracts the web files of a .tar.gz into Map<path, Buffer>.
 *  - stripTopLevel: drop the single top folder GitHub adds (`<repo>-<sha>/`).
 *  - subfolder: publish only this folder (after stripping), re-rooted at the site root.
 * Returns { files, skipped } where skipped counts entries left out (dotfiles, other extensions, other folders).
 */
export function extractTarGz(gzBuffer, {
  stripTopLevel = true,
  subfolder = '',
  maxUnpackedBytes = MAX_UNCOMPRESSED_BYTES,
  maxFiles = MAX_ZIP_FILES,
  maxEntries = MAX_TAR_ENTRIES
} = {}) {
  if (!Buffer.isBuffer(gzBuffer) || gzBuffer.length < 18) throw tarError('Invalid archive: not a gzip file');
  let tar;
  try {
    tar = zlib.gunzipSync(gzBuffer, { maxOutputLength: maxUnpackedBytes });
  } catch (err) {
    if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
      throw tarError(`Archive exceeds the maximum unpacked size (${maxUnpackedBytes} bytes)`);
    }
    throw tarError('Invalid archive: gzip data is corrupt');
  }
  const sub = normalizeSubfolder(subfolder);

  const files = new Map();
  const skipped = { dotfiles: 0, extensions: 0, outside: 0 };
  let total = 0;
  let entries = 0;
  let topName = null;
  let pending = {};
  let offset = 0;
  let sawEnd = false;

  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) {
      sawEnd = true;
      break;
    }
    if (!checksumOk(header)) throw tarError('Corrupt tar header (checksum mismatch)');
    entries += 1;
    if (entries > maxEntries) throw tarError(`Archive has more than ${maxEntries} entries`);

    const size = parseOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0x30);
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) throw tarError('Truncated tar archive');
    const data = tar.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'g') continue; // pax global header (GitHub stores the commit id here)
    if (type === 'x') {
      pending = { ...pending, ...parsePax(data) };
      continue;
    }
    if (type === 'L') {
      pending = { ...pending, path: cString(data, 0, data.length) };
      continue;
    }
    if (type === 'K') {
      pending = { ...pending, linkpath: cString(data, 0, data.length) };
      continue;
    }

    const isUstar = cString(header, 257, 5) === 'ustar';
    const name = cString(header, 0, 100);
    const prefix = isUstar ? cString(header, 345, 155) : '';
    const rawPath = pending.path ?? (prefix ? `${prefix}/${name}` : name);
    pending = {};
    assertSafeRawPath(rawPath);

    let segs = rawPath.split('/').filter((s) => s && s !== '.');
    if (segs.length === 0) continue;
    if (stripTopLevel) {
      if (topName === null) topName = segs[0];
      if (segs[0] !== topName) throw tarError('Archive has more than one top-level folder');
      segs = segs.slice(1);
      if (segs.length === 0) continue; // the top folder itself
    }
    let rel = segs.join('/');
    if (sub) {
      if (rel !== sub && !rel.startsWith(`${sub}/`)) {
        if (type === '0' || type === '\0' || type === '7') skipped.outside += 1;
        continue;
      }
      rel = rel === sub ? '' : rel.slice(sub.length + 1);
      if (!rel) continue;
    }

    if (type === '5') continue; // directory
    if (segs.some((s) => s.startsWith('.')) || rel.split('/').some((s) => s.startsWith('.') || s === '__MACOSX')) {
      skipped.dotfiles += 1; // .gitignore, .github/, .env and the like are never published
      continue;
    }
    if (type === '1' || type === '2') throw tarError(`Symbolic and hard links are not permitted: "${rel}"`);
    if (type !== '0' && type !== '\0' && type !== '7') throw tarError(`Unsupported tar entry type "${type}" for "${rel}"`);

    const ext = path.posix.extname(rel.toLowerCase());
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      skipped.extensions += 1;
      continue;
    }
    const safe = sanitizeRelativePath(rel);
    if (files.has(safe)) throw tarError(`Duplicate archive entry: "${safe}"`);
    if (files.size >= maxFiles) throw tarError(`Archive has more than ${maxFiles} web files to publish`);
    total += data.length;
    if (total > maxUnpackedBytes) throw tarError(`Archive exceeds the maximum unpacked size (${maxUnpackedBytes} bytes)`);
    files.set(safe, Buffer.from(data));
  }

  if (!sawEnd && offset < tar.length) throw tarError('Truncated tar archive');
  if (files.size === 0) {
    throw tarError(sub ? `No web files found in the "${sub}" folder` : 'No web files found in the archive');
  }
  return { files, skipped };
}
