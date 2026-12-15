/**
 * Ask attachments: the limits and checks the page and the server share. Text files only, read in memory for one
 * question and never stored (see src/attachments.js for redaction and trimming).
 */
export const ATTACHMENT_EXTENSIONS = ['.log', '.txt', '.tf', '.tfvars', '.json', '.yaml', '.yml', '.md', '.csv'];
export const MAX_ATTACHMENT_BYTES = 200 * 1024;
export const MAX_ATTACHMENTS = 3;
/** Pasted text this long (or with this many lines) becomes an attachment instead of filling the question box. */
export const PASTE_ATTACHMENT_CHARS = 2000;
export const PASTE_ATTACHMENT_LINES = 25;
export const PASTED_NAME = 'Pasted text.txt';

export function attachmentExtension(name) {
  const m = /\.[A-Za-z0-9]+$/.exec(String(name || ''));
  return m ? m[0].toLowerCase() : '';
}

/** Why this file can't be attached ('' when it can). `count` is how many are attached already. */
export function attachmentProblem(name, size, count = 0) {
  if (count >= MAX_ATTACHMENTS) return `You can attach up to ${MAX_ATTACHMENTS} files to one question.`;
  if (!ATTACHMENT_EXTENSIONS.includes(attachmentExtension(name))) return `${name || 'That file'} isn't a supported text file (${ATTACHMENT_EXTENSIONS.join(' ')}).`;
  if (!(size > 0)) return `${name} is empty.`;
  if (size > MAX_ATTACHMENT_BYTES) return `${name} is ${formatBytes(size)}; the limit is ${formatBytes(MAX_ATTACHMENT_BYTES)} a file.`;
  return '';
}

/** True when a paste should become an attachment rather than question text. */
export function isLargePaste(text) {
  const s = String(text || '');
  return s.length >= PASTE_ATTACHMENT_CHARS || s.split('\n').length >= PASTE_ATTACHMENT_LINES;
}

/** UTF-8 size of a string, the size the server checks. */
export function utf8Bytes(text) {
  return new TextEncoder().encode(String(text || '')).length;
}

export function formatBytes(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1024) return `${v} B`;
  return `${(v / 1024).toFixed(v < 10 * 1024 ? 1 : 0)} KB`;
}
