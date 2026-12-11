// Loads the generated Carbon component manifest (components.json, built by
// app/scripts/build-carbon-manifest.mjs from @carbon/web-components' custom-elements.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'components.json'), 'utf8'));

export const CARBON_VERSION = data.version;
export const ASSET_BASE = data.assetBase; // "/_carbon/<version>"
export const CSS_HREF = `${ASSET_BASE}/carbon.css`;
export const JS_SRC = `${ASSET_BASE}/carbon.js`;
export const ENTRIES = Object.freeze([...data.entries]);
export const TAGS = data.tags; // { 'cds-button': { entry, d, attrs: { name: { t, v?, def?, dep? } } } }
export const OTHER_TAGS = new Set(data.otherTags); // real Carbon tags that are not vendored here
export const HEX_COLORS = new Set(data.hexColors);

export const ASSET_TAGS_HTML = `<link rel="stylesheet" href="${CSS_HREF}" />\n<script type="module" src="${JS_SRC}"></script>`;

export function hasTag(name) {
  return Object.prototype.hasOwnProperty.call(TAGS, name);
}

/** Script URL for one component entry, e.g. entryScript('modal') -> /_carbon/<v>/js/modal.min.js */
export function entryScript(entry) {
  return `${ASSET_BASE}/js/${entry}.min.js`;
}
