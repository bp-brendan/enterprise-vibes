// Starter pages built only from vendored Carbon components. Each passes validateCarbon() with zero errors.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, 'templates');

export const CARBON_TEMPLATES = [
  {
    name: 'shell-dashboard',
    title: 'Dashboard with UI shell',
    description: 'Dark (g100) app shell: header, responsive side nav, breadcrumb, KPI tiles, actionable notification, data table and a progress indicator.',
    components: ['cds-header', 'cds-side-nav', 'cds-breadcrumb', 'cds-tile', 'cds-tag', 'cds-actionable-notification', 'cds-table', 'cds-progress-indicator']
  },
  {
    name: 'form-page',
    title: 'Form page',
    description: 'Labelled multi-section form: text inputs, combo box, select, radio group, number input, textarea, toggle, checkbox, button set, success notification and an FAQ accordion.',
    components: ['cds-form-group', 'cds-form-item', 'cds-text-input', 'cds-combo-box', 'cds-select', 'cds-radio-button-group', 'cds-number-input', 'cds-textarea', 'cds-toggle', 'cds-checkbox', 'cds-button-set', 'cds-accordion']
  },
  {
    name: 'data-table',
    title: 'Data table page',
    description: 'Sortable, filterable data table with toolbar, status tags, pagination and an "Add" modal form.',
    components: ['cds-table', 'cds-table-toolbar', 'cds-pagination', 'cds-modal', 'cds-dropdown', 'cds-text-input', 'cds-tag']
  },
  {
    name: 'landing',
    title: 'Landing page',
    description: 'Marketing page: dark hero with call-to-action buttons, feature clickable tiles, pricing structured list, FAQ accordion and footer links.',
    components: ['cds-header', 'cds-button-set', 'cds-clickable-tile', 'cds-structured-list', 'cds-inline-notification', 'cds-accordion', 'cds-link']
  },
  {
    name: 'request-form',
    title: 'Request form (Vibes Data)',
    description: 'Colleagues send requests that only they and you can see; you approve or decline them in a review table. Saves to the "requests" collection (submit-only) with _data/client.js.',
    components: ['cds-header', 'cds-text-input', 'cds-select', 'cds-textarea', 'cds-inline-notification', 'cds-table', 'cds-button'],
    data: { collection: 'requests', access: 'submit-only' }
  },
  {
    name: 'team-tracker',
    title: 'Team tracker (Vibes Data)',
    description: 'Shared list the whole team can see and add to, with an inline status per item. Saves to the "tasks" collection (users-write) with _data/client.js.',
    components: ['cds-header', 'cds-form-item', 'cds-text-input', 'cds-inline-notification', 'cds-table', 'cds-button'],
    data: { collection: 'tasks', access: 'users-write' }
  }
];

const cache = new Map();

export function listCarbonTemplates() {
  return CARBON_TEMPLATES.map((t) => ({ ...t, components: [...t.components], ...(t.data ? { data: { ...t.data } } : {}) }));
}

/** Returns { name, title, description, components, html } or null for an unknown name. */
export function getCarbonTemplate(name) {
  const meta = CARBON_TEMPLATES.find((t) => t.name === String(name || '').trim().toLowerCase());
  if (!meta) return null;
  if (!cache.has(meta.name)) cache.set(meta.name, fs.readFileSync(path.join(DIR, `${meta.name}.html`), 'utf8'));
  return { ...meta, components: [...meta.components], ...(meta.data ? { data: { ...meta.data } } : {}), html: cache.get(meta.name) };
}
