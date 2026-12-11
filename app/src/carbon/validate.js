// Carbon design-system validator: checks that HTML uses Carbon Web Components properly
// (right component, valid tags/attributes, correct composition, labels, assets, tokens).
// Zero dependencies, linear time, never throws.
import { descendants, parseHtml, textContent } from './html.js';
import { CARBON_VERSION, HEX_COLORS, OTHER_TAGS, TAGS, hasTag } from './manifest.js';
import { GLOBAL_ATTRIBUTES, LAYOUT_PROPERTIES, RAW_ELEMENT_ALTERNATIVES, familyForTag, ruleFor } from './rules.js';

export const MAX_VALIDATE_CHARS = 1_500_000;
const MAX_PER_RULE = 25;
const MAX_TOTAL = 200;

/** Suggested replacements for real Carbon tags that are not vendored in this studio. */
const NOT_VENDORED_ALTERNATIVES = {
  'cds-card': 'cds-tile',
  'cds-overflow-menu': 'cds-icon-button or cds-dropdown',
  'cds-overflow-menu-item': 'cds-dropdown-item',
  'cds-grid': 'Carbon CSS grid classes (class="cds--css-grid" + "cds--css-grid-column cds--lg:col-span-N")',
  'cds-column': 'Carbon CSS grid classes ("cds--css-grid-column cds--sm:col-span-4 cds--lg:col-span-8")',
  'cds-dialog': 'cds-modal',
  'cds-multi-select': 'cds-checkbox-group with cds-checkbox',
  'cds-skip-to-content': 'a plain <a href="#main-content"> link',
  'cds-code-snippet': '<pre><code> styled with Carbon tokens',
  'cds-date-picker': 'cds-text-input type="text" with helper-text describing the date format',
  'cds-slider': 'cds-number-input',
  'cds-password-input': 'cds-text-input type="password"',
  'cds-fluid-textarea': 'cds-textarea inside the form',
  'cds-fluid-dropdown': 'cds-fluid-select',
  'cds-fluid-combo-box': 'cds-fluid-select',
  'cds-fluid-number-input': 'cds-fluid-text-input',
  'cds-fluid-search': 'cds-search',
  'cds-side-panel': 'cds-modal',
  'cds-tearsheet': 'cds-modal size="lg"',
  'cds-user-avatar': 'cds-tag or plain text',
  'cds-skeleton-text': 'cds-loading',
  'cds-notification': 'cds-inline-notification or cds-toast-notification'
};

const COMMON_WRONG_TAGS = {
  'cds-input': 'cds-text-input',
  'cds-text-field': 'cds-text-input',
  'cds-navbar': 'cds-header',
  'cds-nav': 'cds-header-nav',
  'cds-sidebar': 'cds-side-nav',
  'cds-table-header': 'cds-table-header-cell',
  'cds-table-data': 'cds-table-cell',
  'cds-th': 'cds-table-header-cell',
  'cds-td': 'cds-table-cell',
  'cds-tr': 'cds-table-row',
  'cds-option': 'cds-select-item / cds-dropdown-item',
  'cds-badge': 'cds-tag',
  'cds-chip': 'cds-tag',
  'cds-alert': 'cds-inline-notification',
  'cds-toast': 'cds-toast-notification',
  'cds-spinner': 'cds-loading',
  'cds-switch': 'cds-toggle',
  'cds-radio': 'cds-radio-button',
  'cds-radio-group': 'cds-radio-button-group',
  'cds-tab-list': 'cds-tabs',
  'cds-tab-panel': 'a <div role="tabpanel"> referenced by cds-tab target',
  'cds-panel': 'cds-tile',
  'cds-modal-title': 'cds-modal-heading',
  'cds-modal-content': 'cds-modal-body',
  'cds-modal-button': 'cds-modal-footer-button',
  'cds-dropdown-option': 'cds-dropdown-item',
  'cds-select-option': 'cds-select-item',
  'cds-list': 'cds-unordered-list',
  'cds-header-nav-link': 'cds-header-nav-item',
  'cds-side-nav-item': 'cds-side-nav-link',
  'cds-progress': 'cds-progress-bar',
  'cds-step': 'cds-progress-step'
};

function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

function closest(name, candidates, maxDist = 4) {
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = levenshtein(name, c);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return bestD <= maxDist ? best : null;
}

function suggestTag(name) {
  if (COMMON_WRONG_TAGS[name]) return COMMON_WRONG_TAGS[name];
  return closest(name, Object.keys(TAGS), Math.max(2, Math.floor(name.length / 4)));
}

const LABEL_ATTRS = new Set(['label', 'label-text', 'title-text', 'legend-text', 'labeltext', 'titletext', 'legend']);

function isAllowedGlobalAttr(name) {
  return GLOBAL_ATTRIBUTES.has(name) || name.startsWith('aria-') || name.startsWith('data-') || name.startsWith('on');
}

function attrSpec(tag, attr) {
  const rule = ruleFor(tag);
  const base = TAGS[tag]?.attrs?.[attr];
  if (rule?.enums?.[attr]) return { ...(base || { t: 'string' }), t: 'enum', v: rule.enums[attr] };
  return base || null;
}

const FONT_OK = /^\s*(?:["']?IBM Plex (?:Sans|Mono|Serif)|var\(|inherit|initial|unset|revert)/i;
const FONT_SHORTHAND_FAMILY = /(?:["'][^"']+["']|\b(?:serif|sans-serif|monospace|system-ui|cursive|fantasy|arial|helvetica|roboto|inter|georgia|verdana|times)\b)/i;
const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const ALLOWED_CDS_CLASS_IN_CSS = /^cds--(?:css-grid|subgrid|col-|sm\\?:|md\\?:|lg\\?:|xlg\\?:|max\\?:|white|g10|g90|g100|layer|visually-hidden|assistive-text|aspect-ratio|grid-column-hang)/;

function normalizeHex(h) {
  let x = h.slice(1).toLowerCase();
  if (x.length === 3 || x.length === 4) x = x.slice(0, 3).split('').map((c) => c + c).join('');
  if (x.length === 8) x = x.slice(0, 6);
  return `#${x}`;
}

/** Returns offset -> number of newlines before offset (binary search over precomputed positions). */
function lineIndex(text) {
  const nl = [];
  for (let k = text.indexOf('\n'); k !== -1; k = text.indexOf('\n', k + 1)) nl.push(k);
  return (offset) => {
    let lo = 0;
    let hi = nl.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (nl[mid] < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}

/**
 * Validates HTML for proper Carbon usage.
 * @param {string} html
 * @param {{ mode?: 'off'|'report'|'enforce', fragment?: boolean, path?: string }} [opts]
 *   mode: 'enforce' escalates raw-element warnings to errors. fragment: skip page-level checks (assets, lang, viewport).
 * @returns {{ ok: boolean, designSystem: 'carbon', version: string, mode: string, errors: number, warnings: number, violations: Array<{rule:string,severity:'error'|'warn',message:string,line:number,fix:string,path?:string}>, stats: object }}
 */
export function validateCarbon(html, opts = {}) {
  const mode = opts.mode === 'enforce' ? 'enforce' : 'report';
  const fragment = Boolean(opts.fragment);
  const violations = [];
  const perRule = new Map();
  let suppressed = 0;

  const add = (rule, severity, message, line, fix) => {
    const count = (perRule.get(rule) || 0) + 1;
    perRule.set(rule, count);
    if (count > MAX_PER_RULE || violations.length >= MAX_TOTAL) {
      suppressed += 1;
      return;
    }
    const v = { rule, severity, message, line: line || 1, fix: fix || '' };
    if (opts.path) v.path = opts.path;
    violations.push(v);
  };

  let source = typeof html === 'string' ? html : String(html ?? '');
  const stats = { components: 0, distinctComponents: [], rawElements: 0, truncated: false };
  try {
    if (source.length > MAX_VALIDATE_CHARS) {
      source = source.slice(0, MAX_VALIDATE_CHARS);
      stats.truncated = true;
      add('too-large', 'warn', `Only the first ${MAX_VALIDATE_CHARS.toLocaleString('en-US')} characters were checked.`, 1, 'Split very large pages into several files.');
    }
    runChecks(source, { mode, fragment, add, stats });
  } catch (err) {
    // Never throw: report the internal failure as a warning so writes are not blocked by a validator bug.
    add('validator-internal', 'warn', `The design validator could not finish (${String(err?.message || err).slice(0, 120)}).`, 1, '');
  }

  if (suppressed > 0) {
    violations.push({
      rule: 'more-violations',
      severity: 'warn',
      message: `${suppressed} more violation(s) not listed (limit ${MAX_PER_RULE} per rule, ${MAX_TOTAL} total).`,
      line: 1,
      fix: 'Fix the listed ones and validate again.',
      ...(opts.path ? { path: opts.path } : {})
    });
  }
  const errors = violations.filter((v) => v.severity === 'error').length;
  return {
    ok: errors === 0,
    designSystem: 'carbon',
    version: CARBON_VERSION,
    mode,
    errors,
    warnings: violations.length - errors,
    violations,
    stats
  };
}

function runChecks(source, { mode, fragment, add, stats }) {
  const { root, elements, unclosed } = parseHtml(source);
  const ids = new Map();
  const usedEntries = new Map(); // entry -> first line used
  const distinct = new Set();
  const loadedEntries = new Set();
  let loadsAll = false;
  let hasCarbonCss = false;
  let hasCarbonJs = false;
  let firstCdsLine = 0;

  for (const el of elements) {
    const id = el.attrs.get('id');
    if (id) {
      if (ids.has(id)) add('duplicate-id', 'warn', `id="${id}" is used more than once (first on line ${ids.get(id)}).`, el.line, 'Give every element a unique id; tabs, labels and modals rely on them.');
      else ids.set(id, el.line);
    }
  }

  for (const el of elements) {
    const name = el.name;

    // ---- assets ----
    if (name === 'script' || name === 'link') {
      checkAssetElement(el, { add, onCss: () => (hasCarbonCss = true), onJs: (entry) => {
        hasCarbonJs = true;
        if (entry === '*') loadsAll = true;
        else loadedEntries.add(entry);
      } });
    }
    if (name === 'script' && el.raw && !el.attrs.has('src')) checkScriptText(el, add);
    if (name === 'style' && el.raw) checkCss(el.raw, el.rawLine || el.line, add);
    if (el.attrs.has('style')) checkInlineStyle(el, add);

    // ---- raw elements with a Carbon equivalent ----
    let rawKey = null;
    if (name === 'input') {
      const type = String(el.attrs.get('type') || 'text').toLowerCase();
      rawKey = `input:${type}`;
    } else if (RAW_ELEMENT_ALTERNATIVES[name]) rawKey = name;
    if (rawKey && RAW_ELEMENT_ALTERNATIVES[rawKey] && !insideTemplate(el)) {
      stats.rawElements += 1;
      add(
        'raw-element',
        mode === 'enforce' ? 'error' : 'warn',
        `Raw <${name}${name === 'input' ? ` type="${rawKey.slice(6)}"` : ''}> used where a Carbon component exists.`,
        el.line,
        `Use ${RAW_ELEMENT_ALTERNATIVES[rawKey]}.`
      );
    }

    if (name === 'img' && !el.attrs.has('alt')) {
      add('img-alt', 'warn', '<img> has no alt attribute.', el.line, 'Add alt="description" (or alt="" for decorative images).');
    }

    if (!name.startsWith('cds-')) continue;

    // ---- Carbon components ----
    stats.components += 1;
    if (!firstCdsLine) firstCdsLine = el.line;
    if (el.selfClosing) {
      add('self-closing-custom-element', 'error', `<${name} /> is not valid HTML: custom elements cannot self-close, so everything after it becomes its child.`, el.line, `Write <${name} …></${name}>.`);
    } else if (el.implicitlyClosed) {
      add('unclosed-custom-element', 'error', `<${name}> is never closed.`, el.line, `Add </${name}> in the right place.`);
    }

    if (!hasTag(name)) {
      if (OTHER_TAGS.has(name)) {
        const alt = NOT_VENDORED_ALTERNATIVES[name];
        add('component-not-vendored', 'error', `<${name}> is a Carbon component but it is not included in this studio's Carbon bundle (v${CARBON_VERSION}), so it will not render.`, el.line, alt ? `Use ${alt}.` : 'Use a vendored component (MCP list_carbon_components).');
      } else {
        const s = suggestTag(name);
        add('unknown-component', 'error', `<${name}> is not a Carbon Web Component.`, el.line, s ? `Did you mean ${s.startsWith('cds-') ? `<${s}>` : s}?` : 'Use only tags from list_carbon_components.');
      }
      continue;
    }
    distinct.add(name);
    const entry = TAGS[name].entry;
    if (!usedEntries.has(entry)) usedEntries.set(entry, el.line);

    checkAttributes(el, add);
    checkComposition(el, ids, add);
  }

  for (const el of unclosed) {
    // reported above for cds-* elements in document order; nothing else to do here
    void el;
  }

  stats.distinctComponents = [...distinct].sort();

  // cds-button type="submit" cannot submit a light-DOM <form> from inside its shadow root.
  const scriptsText = elements.filter((e) => e.name === 'script').map((e) => e.raw || '').join('\n');
  if (!/requestSubmit|\.submit\(\)/.test(scriptsText) && !elements.some((e) => e.name === 'script' && e.attrs.has('src') && !/_carbon\//.test(e.attrs.get('src')))) {
    const submit = elements.find((e) => e.name === 'cds-button' && String(e.attrs.get('type') || '').toLowerCase() === 'submit' && hasAncestor(e, 'form'));
    if (submit) {
      add('submit-not-wired', 'warn', 'cds-button type="submit" does not submit its <form> on its own (it renders in shadow DOM).', submit.line, "Add a script: form.querySelector('cds-button[type=\"submit\"]').addEventListener('click', () => form.requestSubmit());");
    }
  }

  if (!fragment) {
    const htmlEl = elements.find((e) => e.name === 'html');
    if (htmlEl && !htmlEl.attrs.get('lang')) add('html-lang', 'warn', '<html> has no lang attribute.', htmlEl.line, 'Add lang="en" (or the page language).');
    if (!elements.some((e) => e.name === 'meta' && String(e.attrs.get('name') || '').toLowerCase() === 'viewport')) {
      add('viewport', 'warn', 'No <meta name="viewport"> tag, so the page will not be responsive on phones.', 1, 'Add <meta name="viewport" content="width=device-width, initial-scale=1" /> to <head>.');
    }
    if (!hasCarbonCss) {
      add('assets-missing-css', 'error', `Carbon styles are not loaded (fonts, theme tokens and grid).`, headLine(elements), `Add <link rel="stylesheet" href="/_carbon/${CARBON_VERSION}/carbon.css" /> to <head>.`);
    }
    if (stats.components > 0 && !hasCarbonJs) {
      add('assets-missing-js', 'error', 'Carbon components are used but the Carbon script is not loaded, so they will not render.', firstCdsLine || headLine(elements), `Add <script type="module" src="/_carbon/${CARBON_VERSION}/carbon.js"></script> to <head>.`);
    } else if (hasCarbonJs && !loadsAll) {
      for (const [entry, line] of usedEntries) {
        if (!loadedEntries.has(entry)) {
          add('assets-entry-missing', 'error', `A ${entry} component is used but /_carbon/${CARBON_VERSION}/js/${entry}.min.js is not loaded.`, line, `Load /_carbon/${CARBON_VERSION}/carbon.js (all components) or add <script type="module" src="/_carbon/${CARBON_VERSION}/js/${entry}.min.js"></script>.`);
        }
      }
    }
  }
  void root;
}

function headLine(elements) {
  const head = elements.find((e) => e.name === 'head');
  return head ? head.line : 1;
}

function hasAncestor(el, name) {
  for (let p = el.parent; p; p = p.parent) if (p.name === name) return true;
  return false;
}

function insideTemplate(el) {
  for (let p = el.parent; p; p = p.parent) if (p.name === 'template') return true;
  return false;
}

function checkAssetElement(el, { add, onCss, onJs }) {
  const isScript = el.name === 'script';
  const url = String((isScript ? el.attrs.get('src') : el.attrs.get('href')) || '').trim();
  if (!url) return;
  if (/s81c\.com\/common\/carbon|\/@carbon\/|unpkg\.com\/@carbon|jsdelivr\.net\/npm\/@carbon|carbon-components/i.test(url)) {
    add('assets-external-carbon', 'warn', `Carbon is loaded from an external CDN (${url.slice(0, 80)}).`, el.line, `Use the studio's vendored copy: /_carbon/${CARBON_VERSION}/${isScript ? 'carbon.js' : 'carbon.css'}.`);
    return;
  }
  const m = url.match(/^(.*?)_carbon\/([^/]+)\/(.+?)(?:[?#].*)?$/);
  if (!m) return;
  const [, prefix, version, file] = m;
  if (prefix !== '/') {
    add('assets-relative-path', 'error', `Carbon asset path "${url}" is not root-absolute, so it breaks under share links (/s/<token>/).`, el.line, `Use "/_carbon/${version}/${file}".`);
  }
  if (version !== CARBON_VERSION) {
    add('assets-version', 'error', `Carbon v${version} is not available here; this studio vendors v${CARBON_VERSION}.`, el.line, `Use /_carbon/${CARBON_VERSION}/${file}.`);
  }
  if (isScript) {
    if (String(el.attrs.get('type') || '').toLowerCase() !== 'module') {
      add('assets-not-module', 'error', 'Carbon scripts are ES modules and only load with type="module".', el.line, `<script type="module" src="/_carbon/${CARBON_VERSION}/${file}"></script>`);
    }
    if (file === 'carbon.js') onJs('*');
    else {
      const e = file.match(/^js\/([a-z0-9-]+)\.min\.js$/);
      if (e) onJs(e[1]);
    }
  } else if (file === 'carbon.css' && /stylesheet/i.test(String(el.attrs.get('rel') || ''))) {
    onCss();
  }
}

function checkScriptText(el, add) {
  const text = el.raw;
  if (text.indexOf('cds-') === -1) return;
  const seen = new Set();
  const lineOffset = lineIndex(text);
  const re = /(?:<\s*|createElement\(\s*['"`])(cds-[a-z0-9-]+)/g;
  let m;
  while ((m = re.exec(text))) {
    const tag = m[1];
    if (seen.has(tag)) continue;
    seen.add(tag);
    if (hasTag(tag)) continue;
    const line = (el.rawLine || el.line) + lineOffset(m.index);
    if (OTHER_TAGS.has(tag)) {
      add('component-not-vendored', 'error', `Script creates <${tag}>, which is not in this studio's Carbon bundle.`, line, NOT_VENDORED_ALTERNATIVES[tag] ? `Use ${NOT_VENDORED_ALTERNATIVES[tag]}.` : 'Use a vendored component.');
    } else {
      const s = suggestTag(tag);
      add('unknown-component', 'error', `Script creates <${tag}>, which is not a Carbon Web Component.`, line, s ? `Did you mean ${s}?` : 'Use only tags from list_carbon_components.');
    }
  }
}

function checkAttributes(el, add) {
  const tag = el.name;
  const known = TAGS[tag].attrs;
  for (const a of el.attrList) {
    const name = a.name;
    const spec = attrSpec(tag, name);
    if (!spec) {
      if (isAllowedGlobalAttr(name)) continue;
      const camel = Object.keys(known).find((k) => k.replace(/-/g, '') === name.replace(/-/g, ''));
      const labelAttr = LABEL_ATTRS.has(name) ? (ruleFor(tag)?.name || []).find((s) => s.startsWith('attr:') && s !== 'attr:aria-label') : null;
      const near = camel || (labelAttr ? labelAttr.slice(5) : null) || closest(name, Object.keys(known), 3);
      add('unknown-attribute', 'warn', `<${tag}> has no "${name}" attribute.`, el.line, near ? `Did you mean ${near}?` : `Known attributes: ${Object.keys(known).slice(0, 12).join(', ') || '(none)'}.`);
      continue;
    }
    if (spec.dep) {
      add('deprecated-attribute', 'warn', `"${name}" on <${tag}> is deprecated${typeof spec.dep === 'string' ? `: ${spec.dep}` : '.'}`, el.line, 'Use the replacement named in the message.');
    }
    if (spec.t === 'boolean') {
      if (a.hasValue && /^(false|0|no|off)$/i.test(a.value.trim())) {
        add('boolean-attribute-false', 'warn', `${name}="${a.value}" on <${tag}> still turns ${name} ON (boolean attributes are on when present).`, el.line, `Remove the ${name} attribute to turn it off.`);
      }
    } else if (spec.t === 'enum') {
      const v = a.value.trim();
      if (!spec.v.includes(v) && !(v === '' && !a.hasValue && spec.v.includes(''))) {
        add('invalid-attribute-value', 'error', `${name}="${a.value}" is not valid on <${tag}>.`, el.line, `Use one of: ${spec.v.filter(Boolean).join(', ')}.`);
      }
    } else if (spec.t === 'number') {
      if (a.value.trim() !== '' && !Number.isFinite(Number(a.value))) {
        add('invalid-attribute-value', 'warn', `${name}="${a.value}" on <${tag}> should be a number.`, el.line, `Use a numeric value, e.g. ${name}="10".`);
      }
    }
  }
}

function nonEmptyAttr(el, name) {
  return el.attrs.has(name) && String(el.attrs.get(name)).trim() !== '';
}

function hasDescendant(el, pred) {
  for (const d of descendants(el)) if (pred(d)) return true;
  return false;
}

function checkComposition(el, ids, add) {
  const tag = el.name;
  const rule = ruleFor(tag);
  if (!rule) return;
  const fam = familyForTag(tag);
  const famHint = fam ? ` (see get_carbon_component("${fam.id}"))` : '';

  if (rule.parents) {
    let parent = el.parent;
    while (parent && parent.name === 'template') parent = parent.parent;
    const pname = parent && parent.name !== '#root' ? parent.name : null;
    if (!pname || !rule.parents.includes(pname)) {
      add('invalid-parent', 'error', `<${tag}> must be a direct child of ${rule.parents.map((p) => `<${p}>`).join(' or ')}${pname ? ` (found inside <${pname}>)` : ''}.`, el.line, `Move it inside ${rule.parents.map((p) => `<${p}>`).join(' or ')}${famHint}.`);
    }
  }
  if (rule.ancestors) {
    let ok = false;
    for (let p = el.parent; p; p = p.parent) if (rule.ancestors.includes(p.name)) ok = true;
    if (!ok) add('missing-ancestor', 'error', `<${tag}> must be inside ${rule.ancestors.map((p) => `<${p}>`).join(' or ')}.`, el.line, `Wrap it in ${rule.ancestors.map((p) => `<${p}>`).join(' or ')}${famHint}.`);
  }
  if (rule.slot && el.attrs.get('slot') !== rule.slot) {
    add('wrong-slot', 'error', `<${tag}> must have slot="${rule.slot}" or it will not be shown.`, el.line, `Add slot="${rule.slot}".`);
  }
  for (const child of rule.children || []) {
    const options = Array.isArray(child) ? child : [child];
    if (!hasDescendant(el, (d) => options.includes(d.name))) {
      add('missing-child', 'error', `<${tag}> has no ${options.map((o) => `<${o}>`).join(' or ')} inside.`, el.line, `Add ${options.map((o) => `<${o}>`).join(' or ')}${famHint}.`);
    }
  }
  for (const r of rule.required || []) {
    if (!nonEmptyAttr(el, r)) add('missing-required-attribute', 'error', `<${tag}> needs a non-empty ${r} attribute.`, el.line, `Add ${r}="…"${famHint}.`);
  }
  for (const r of rule.recommended || []) {
    if (!el.attrs.has(r)) add('missing-recommended-attribute', 'warn', `<${tag}> should set ${r}.`, el.line, `Add ${r}="…".`);
  }
  if (rule.name) {
    const satisfied = rule.name.some((src) => {
      if (src === 'text') return textContent(el, 200) !== '';
      const [kind, val] = src.split(':');
      if (kind === 'attr') return nonEmptyAttr(el, val);
      if (kind === 'slot') return hasDescendant(el, (d) => d.attrs.get('slot') === val && textContent(d, 50) !== '');
      if (kind === 'child') return hasDescendant(el, (d) => d.name === val && textContent(d, 50) !== '');
      return false;
    });
    if (!satisfied) {
      const how = rule.name
        .map((s) => (s === 'text' ? 'visible text content' : s.startsWith('attr:') ? `${s.slice(5)}="…"` : s.startsWith('slot:') ? `a child with slot="${s.slice(5)}"` : `a <${s.slice(6)}>`))
        .join(' or ');
      add('missing-accessible-name', 'error', `<${tag}> has no label or accessible name.`, el.line, `Add ${how}.`);
    }
  }
  if (tag === 'cds-tab') {
    const target = el.attrs.get('target');
    if (target && !ids.has(target)) add('tab-target-missing', 'warn', `cds-tab target="${target}" does not match any element id.`, el.line, `Add a panel <div id="${target}" role="tabpanel">.`);
  }
}

// ---------------------------------------------------------------------------
// CSS checks
// ---------------------------------------------------------------------------
function checkDecl(prop, value, line, add, { cdsHost, selector }) {
  const p = prop.trim().toLowerCase();
  const v = value.trim();
  if (!p) return;
  if (p === 'font-family' && !FONT_OK.test(v)) {
    add('non-plex-font', 'warn', `font-family: ${v.slice(0, 60)} is not IBM Plex.`, line, "Use font-family: 'IBM Plex Sans', system-ui, sans-serif (or inherit).");
  } else if (p === 'font' && FONT_SHORTHAND_FAMILY.test(v) && !/plex|var\(|inherit/i.test(v)) {
    add('non-plex-font', 'warn', `font: ${v.slice(0, 60)} sets a non-Plex family.`, line, "Use 'IBM Plex Sans' in the font family.");
  }
  if (!p.startsWith('--')) {
    for (const m of v.matchAll(HEX_RE)) {
      if (!HEX_COLORS.has(normalizeHex(m[0]))) {
        add('non-token-color', 'warn', `${p}: ${m[0]} is not a Carbon colour.`, line, 'Use a Carbon token, e.g. var(--cds-text-primary), var(--cds-background), var(--cds-layer-01), var(--cds-border-subtle), var(--cds-interactive).');
      }
    }
  }
  if (cdsHost && !p.startsWith('--') && !LAYOUT_PROPERTIES.test(p)) {
    add('style-override', 'warn', `${selector ? `"${selector.slice(0, 60)}" sets` : 'Inline style sets'} ${p} on a Carbon component, overriding its design.`, line, 'Only set layout (margin, grid placement, width) on cds-* elements; use attributes (kind, size, type) or Carbon tokens for appearance.');
  }
}

function checkInlineStyle(el, add) {
  const style = String(el.attrs.get('style') || '');
  const cdsHost = el.name.startsWith('cds-');
  for (const decl of style.split(';')) {
    const idx = decl.indexOf(':');
    if (idx <= 0) continue;
    checkDecl(decl.slice(0, idx), decl.slice(idx + 1), el.line, add, { cdsHost, selector: '' });
  }
}

export function checkCss(cssText, baseLine, add) {
  const css = String(cssText).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const lineOffset = lineIndex(css);
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const selector = m[1].trim();
    if (selector.startsWith('@font-face')) continue;
    const lineStart = baseLine + lineOffset(m.index + (m[1].length - m[1].trimStart().length));
    const bodyStart = m.index + m[1].length + 1;
    const targetsCds = /(^|[\s>+~,(])cds-[a-z0-9-]+/.test(selector);
    const internalClass = [...selector.matchAll(/\.(cds--[A-Za-z0-9_\\:-]+)/g)].map((x) => x[1]).find((c) => !ALLOWED_CDS_CLASS_IN_CSS.test(c));
    if (/::part\(/.test(selector)) {
      add('style-override', 'warn', `"${selector.slice(0, 60)}" restyles a Carbon component's internal part.`, lineStart, 'Use component attributes (kind, size, type) or Carbon tokens instead of ::part() overrides.');
    } else if (internalClass) {
      add('style-override', 'warn', `"${selector.slice(0, 60)}" targets Carbon's internal class .${internalClass}, which lives in shadow DOM and must not be overridden.`, lineStart, 'Style your own classes; use component attributes or Carbon tokens for component appearance.');
    }
    const body = m[2];
    let offset = 0;
    for (const decl of body.split(';')) {
      const idx = decl.indexOf(':');
      const declLine = baseLine + lineOffset(bodyStart + offset + (decl.length - decl.trimStart().length));
      offset += decl.length + 1;
      if (idx <= 0) continue;
      checkDecl(decl.slice(0, idx), decl.slice(idx + 1), declLine, add, { cdsHost: targetsCds, selector });
    }
  }
}
