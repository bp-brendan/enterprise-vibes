import path from 'node:path';
import zlib from 'node:zlib';

// Authoritative upload limits. Docs, llms.txt and the agent guide are generated from these.
export const MAX_ZIP_FILES = 100;
export const MAX_UNCOMPRESSED_BYTES = 15 * 1024 * 1024; // 15 MB total extracted (actual inflated bytes)
export const MAX_UPLOAD_BODY_BYTES = 20 * 1024 * 1024; // 20 MB JSON request body (base64 payload)

function zipError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

export const ALLOWED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.txt',
  '.md',
  '.woff',
  '.woff2',
  '.xml'
]);

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8'
};

export function getMimeType(filePath) {
  const ext = path.posix.extname(filePath.toLowerCase());
  return MIME_TYPES[ext] || 'application/octet-stream';
}

export function isTextExtension(filePath) {
  const ext = path.posix.extname(filePath.toLowerCase());
  return ['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.xml'].includes(ext);
}

/**
 * Validates and normalizes an uploaded relative file path to block zip-slip,
 * absolute paths, hidden dotfiles, and disallowed file extensions.
 */
export function sanitizeRelativePath(rawName) {
  if (typeof rawName !== 'string' || rawName.length === 0 || rawName.includes('\0')) {
    throw zipError(`Invalid file path: "${rawName}"`);
  }

  if (rawName.includes('\\')) {
    throw zipError(`Backslashes are not permitted in path: "${rawName}"`);
  }

  if (rawName.startsWith('/')) {
    throw zipError(`Absolute paths are not permitted: "${rawName}"`);
  }

  const segments = rawName.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (segments.length === 0) {
    throw zipError(`Empty normalized path from "${rawName}"`);
  }

  for (const seg of segments) {
    if (seg === '..' || seg.includes('..')) {
      throw zipError(`Path traversal rejected: "${rawName}"`);
    }
    if (seg.startsWith('.') || seg === '__MACOSX') {
      throw zipError(`Hidden or system metadata entry rejected: "${rawName}"`);
    }
  }

  const normalized = segments.join('/');
  const ext = path.posix.extname(normalized.toLowerCase());
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw zipError(`Unsupported file extension "${ext || '(none)'}" for "${normalized}"`);
  }

  return normalized;
}

// Standard IEEE 802.3 CRC32 table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Extracts a ZIP archive buffer into a Map<normalizedPath, Buffer>.
 * Supports Stored (method 0) and Deflate (method 8).
 * Strips a single common top-level wrapper folder (e.g. my-site/index.html -> index.html)
 * if all files share it.
 *
 * Zip-bomb defences: the extracted total is counted from ACTUAL inflated bytes, each inflate
 * is capped at the remaining budget, declared sizes must match, and local-header/data ranges
 * may not be duplicated, overlap each other, or overlap the central directory.
 */
export function extractZip(zipBuffer) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw zipError('Invalid ZIP archive: buffer too small');
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw zipError('Invalid ZIP archive: End of Central Directory not found');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw zipError('ZIP64 archives are not supported');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw zipError('Invalid ZIP archive: central directory bounds exceeded');
  }

  const rawFiles = [];
  const usedRanges = [];
  let cursor = cdOffset;
  let totalInflated = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cdOffset + cdSize || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw zipError('Invalid ZIP archive: corrupt central directory header');
    }

    const flags = zipBuffer.readUInt16LE(cursor + 8);
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const fileNameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const externalAttrs = zipBuffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const fileNameStart = cursor + 46;
    if (fileNameStart + fileNameLen > cdOffset + cdSize) {
      throw zipError('Invalid ZIP archive: corrupt central directory file name');
    }
    const rawName = zipBuffer.subarray(fileNameStart, fileNameStart + fileNameLen).toString('utf8');
    cursor = fileNameStart + fileNameLen + extraLen + commentLen;

    // Skip directories and macOS resource fork metadata
    if (rawName.endsWith('/')) {
      continue;
    }
    if (rawName.startsWith('__MACOSX/') || rawName.split('/').some((seg) => seg.startsWith('._') || seg === '.DS_Store')) {
      continue;
    }

    // Reject symlinks (Unix mode S_IFLNK = 0o120000 in upper 16 bits)
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw zipError(`Symbolic links are not permitted in uploaded ZIP: "${rawName}"`);
    }

    if (flags & 0x0001) {
      throw zipError(`Encrypted ZIP entries are not supported: "${rawName}"`);
    }

    if (rawFiles.length >= MAX_ZIP_FILES) {
      throw zipError(`ZIP archive exceeds maximum allowed file count (${MAX_ZIP_FILES})`);
    }

    if (uncompressedSize > MAX_UNCOMPRESSED_BYTES - totalInflated) {
      throw zipError(`ZIP archive exceeds maximum extracted size (${MAX_UNCOMPRESSED_BYTES} bytes)`);
    }

    // Read local file header
    if (localHeaderOffset + 30 > cdOffset || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw zipError(`Invalid local file header for "${rawName}"`);
    }

    const lfhNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > cdOffset) {
      throw zipError(`Truncated or overlapping ZIP entry data for "${rawName}"`);
    }

    // Reject duplicate or overlapping entries (a classic zip-bomb amplification trick)
    for (const [s, e] of usedRanges) {
      if (localHeaderOffset < e && dataEnd > s) {
        throw zipError(`Overlapping ZIP entries are not permitted ("${rawName}")`);
      }
    }
    usedRanges.push([localHeaderOffset, Math.max(dataEnd, localHeaderOffset + 30)]);

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    const remaining = MAX_UNCOMPRESSED_BYTES - totalInflated;
    let content;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) {
        throw zipError(`Stored ZIP entry size mismatch for "${rawName}"`);
      }
      content = Buffer.from(compressedSlice);
    } else if (method === 8) {
      try {
        content = zlib.inflateRawSync(compressedSlice, { maxOutputLength: Math.max(1, remaining) });
      } catch (err) {
        if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
          throw zipError(`ZIP archive exceeds maximum extracted size (${MAX_UNCOMPRESSED_BYTES} bytes)`);
        }
        throw zipError(`Corrupt compressed data for "${rawName}"`);
      }
    } else {
      throw zipError(`Unsupported ZIP compression method (${method}) for "${rawName}"`);
    }

    if (content.length !== uncompressedSize) {
      throw zipError(`ZIP entry size does not match its header for "${rawName}"`);
    }

    totalInflated += content.length;
    if (totalInflated > MAX_UNCOMPRESSED_BYTES) {
      throw zipError(`ZIP archive exceeds maximum extracted size (${MAX_UNCOMPRESSED_BYTES} bytes)`);
    }

    if (crc32(content) !== expectedCrc) {
      throw zipError(`CRC32 checksum mismatch for "${rawName}"`);
    }

    rawFiles.push({ rawName, content });
  }

  // Detect single top-level wrapper folder (common when zipping a folder on macOS/Windows)
  let stripPrefix = '';
  if (rawFiles.length > 0) {
    const firstSegments = rawFiles.map((f) => f.rawName.split('/').filter(Boolean));
    const allNested = firstSegments.every((segs) => segs.length > 1);
    const candidateRoot = firstSegments[0][0];
    if (
      allNested &&
      candidateRoot &&
      candidateRoot !== '..' &&
      firstSegments.every((segs) => segs[0] === candidateRoot)
    ) {
      stripPrefix = `${candidateRoot}/`;
    }
  }

  const files = new Map();
  for (const item of rawFiles) {
    const trimmed = stripPrefix && item.rawName.startsWith(stripPrefix)
      ? item.rawName.slice(stripPrefix.length)
      : item.rawName;
    const safePath = sanitizeRelativePath(trimmed);
    if (files.has(safePath)) {
      throw zipError(`Duplicate ZIP entry: "${safePath}"`);
    }
    files.set(safePath, item.content);
  }

  if (files.size === 0) {
    throw zipError('ZIP archive contained no valid web files');
  }

  return files;
}

/**
 * Serializes a Map<path, Buffer|string> or plain object into a standard ZIP Buffer.
 */
export function createZip(fileEntries) {
  const entries = fileEntries instanceof Map
    ? Array.from(fileEntries.entries())
    : Object.entries(fileEntries);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const [filePath, rawContent] of entries) {
    const safePath = sanitizeRelativePath(filePath);
    const nameBuf = Buffer.from(safePath, 'utf8');
    const dataBuf = Buffer.isBuffer(rawContent) ? rawContent : Buffer.from(String(rawContent), 'utf8');
    const deflated = zlib.deflateRawSync(dataBuf);
    const useDeflate = deflated.length < dataBuf.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : dataBuf;
    const crc = crc32(dataBuf);

    // Local file header (30 bytes)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, payload);

    // Central directory header (46 bytes)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}
