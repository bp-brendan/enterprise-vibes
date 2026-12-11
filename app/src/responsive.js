/**
 * Light responsive-layout checks shared by the Carbon validator and the plain (non-Carbon) save check.
 *
 *   viewport      no <meta name="viewport" content="width=device-width, ...">
 *   fixed-width   body, html, main or a page container gets a fixed width (or min-width) over 480 px
 *
 * Deliberately conservative: it reads <style> blocks and style="" attributes with regular expressions and only
 * flags selectors that clearly target the page frame, so ordinary components with a fixed width are left alone.
 */

export const MAX_FIXED_WIDTH_PX = 480;
export const VIEWPORT_TAG = '<meta name="viewport" content="width=device-width, initial-scale=1">';

/** Responsive requirements given to watsonx.ai in both modes (Carbon mode adds the grid line). */
export const RESPONSIVE_PROMPT_RULES = [
  `The page MUST be responsive: it must work on a phone (360 px wide), a tablet (768 px) and a desktop. Keep or add ${VIEWPORT_TAG} in <head>.`,
  'Use fluid layouts (CSS grid or flexbox, percentages, max-width, minmax()) and stack columns on narrow screens with media queries. Never give body, main or page containers a fixed width or min-width over 480px; no horizontal page scrolling.',
  'Images and media: max-width: 100%; height: auto. Wrap wide tables in a container with overflow-x: auto. Touch targets at least 44px; body text at least 16px.'
];
/** One-sentence version for the plain (non-Carbon) watsonx.ai prompt, which has a tight token budget. */
export const RESPONSIVE_PROMPT_SHORT =
  `Make HTML pages responsive (phone 360px, tablet 768px, desktop): keep ${VIEWPORT_TAG}, use fluid grid/flexbox layouts that stack on narrow screens, and never give body, main or containers a fixed width over 480px.`;
export const CARBON_RESPONSIVE_PROMPT_RULE =
  'In Carbon mode, lay out with the Carbon CSS grid (div.cds--css-grid > div.cds--css-grid-column with cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-N) so columns stack at the sm/md breakpoints; use @media (min-width: 42rem / 66rem) for any custom breakpoints.';

// The page frame: body/html/main and the usual wrapper class/id names.
const FRAME_SELECTOR = /(?:^|[\s>+~,(])(?:html|body|main)(?=$|[\s>+~,.:#[)])|[.#](?:container|wrapper|wrap|page|app|root|layout|main|content|site|shell)(?=$|[\s>+~,.:#[)-])/i;
const FRAME_CLASS = /(?:^|\s)(?:container|wrapper|wrap|page|app|root|layout|main|content|site|shell)(?:\s|$)/i;
const FRAME_TAGS = new Set(['html', 'body', 'main']);

function pxOver(value) {
  const m = String(value).trim().match(/^(\d+(?:\.\d+)?)px\b/i);
  return m && Number(m[1]) > MAX_FIXED_WIDTH_PX ? m[0] : null;
}

function lineAt(text, index) {
  let n = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) n += 1;
  return n;
}

function* declarations(body) {
  for (const decl of String(body).split(';')) {
    const idx = decl.indexOf(':');
    if (idx <= 0) continue;
    yield [decl.slice(0, idx).trim().toLowerCase(), decl.slice(idx + 1).replace(/!important/i, '').trim()];
  }
}

/**
 * @param {string} html  full page source
 * @param {(rule: string, message: string, line: number, fix: string) => void} report
 * @param {{ fragment?: boolean }} [opts]  fragment: skip the page-level viewport check
 */
export function checkResponsive(html, report, { fragment = false } = {}) {
  const source = String(html ?? '');

  if (!fragment) {
    const metas = [...source.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
    const viewport = metas.find((m) => /\bname\s*=\s*["']?viewport\b/i.test(m));
    if (!viewport) {
      report('viewport', 'No <meta name="viewport"> tag, so phones show a zoomed-out desktop page.', 1, `Add ${VIEWPORT_TAG} to <head>.`);
    } else if (!/width\s*=\s*device-width/i.test(viewport)) {
      report('viewport', 'The viewport tag does not use width=device-width, so the page will not adapt to phones.', lineAt(source, source.indexOf(viewport)), `Use ${VIEWPORT_TAG}.`);
    }
  }

  // <style> blocks: frame selectors with width/min-width over the limit. Rules inside a min-width media query
  // (desktop-only widths) are fine, so those blocks are skipped.
  for (const block of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const css = block[1].replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    const base = block.index + block[0].indexOf(block[1]);
    const skip = [];
    for (const mq of css.matchAll(/@media[^{]*min-width[^{]*\{/gi)) {
      let depth = 1;
      let i = mq.index + mq[0].length;
      for (; i < css.length && depth > 0; i += 1) {
        if (css[i] === '{') depth += 1;
        else if (css[i] === '}') depth -= 1;
      }
      skip.push([mq.index, i]);
    }
    for (const rule of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      if (skip.some(([a, b]) => rule.index >= a && rule.index < b)) continue;
      const selector = rule[1].trim();
      if (!FRAME_SELECTOR.test(selector)) continue;
      for (const [prop, value] of declarations(rule[2])) {
        if (prop !== 'width' && prop !== 'min-width') continue;
        const px = pxOver(value);
        if (px) {
          report(
            'fixed-width',
            `"${selector.slice(0, 60)}" has ${prop}: ${px}, wider than a phone screen, so the page scrolls sideways.`,
            lineAt(source, base + rule.index + (rule[1].length - rule[1].trimStart().length)),
            `Use max-width: ${px}; width: 100% (or a percentage / the grid) instead.`
          );
        }
      }
    }
  }

  // style="" on body/html/main or an element with a frame class.
  for (const tag of source.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*\bstyle\s*=\s*("([^"]*)"|'([^']*)')[^>]*)>/gi)) {
    const name = tag[1].toLowerCase();
    const attrs = tag[2];
    const cls = (attrs.match(/\bclass\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
    const id = (attrs.match(/\bid\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
    if (!FRAME_TAGS.has(name) && !FRAME_CLASS.test(cls) && !FRAME_CLASS.test(id)) continue;
    for (const [prop, value] of declarations(tag[4] ?? tag[5] ?? '')) {
      if (prop !== 'width' && prop !== 'min-width') continue;
      const px = pxOver(value);
      if (px) {
        report('fixed-width', `<${name}> has an inline ${prop}: ${px}, wider than a phone screen.`, lineAt(source, tag.index), `Use max-width: ${px}; width: 100% instead.`);
      }
    }
  }
}

/** Report-only responsive check for non-Carbon pages. Returns violations (all warnings). */
export function responsiveViolations(html, { path } = {}) {
  const out = [];
  checkResponsive(html, (rule, message, line, fix) => {
    if (out.length < 25) out.push({ rule, severity: 'warn', message, line, fix, ...(path ? { path } : {}) });
  });
  return out;
}
