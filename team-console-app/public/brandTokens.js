/**
 * Design tokens to CSS, shared by the page (live changes in Customize) and the server (index.html is served with the
 * team's tokens already inline, so the first paint is the team's look, not the default). No DOM: plain functions.
 */

/** White or near-black, whichever reads better on `hex`. */
export function readableInk(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return '#FFFFFF';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (1.05 / (L + 0.05)) >= ((L + 0.05) / (0.0161 + 0.05)) ? '#FFFFFF' : '#161616';
}

function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
}
function rgbHex(rgb) {
  return `#${rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('')}`;
}
function relLuminance(rgb) {
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastRatio(a, b) {
  const [hi, lo] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Header button colors for one token set: the header color mixed 12% toward its ink (20% on hover, 26% for the
 * border), so buttons read as a quiet tint of the header. When that would drop the text below 4.5:1 (mid-tone custom
 * headers), the tint is reduced, then taken the other way (darker under light text, lighter under dark text), and
 * as a last resort the ink switches to whichever of white or near-black reads better.
 */
export function headerButtonTokens(set) {
  const bg = hexRgb(set?.['--tc-header-bg']);
  if (!bg) return {};
  const mixToward = (target, p) => bg.map((c, i) => c * (1 - p) + target[i] * p);
  const attempt = (ink) => {
    const away = relLuminance(ink) > 0.5 ? [0, 0, 0] : [255, 255, 255];
    const options = [[ink, 0.12, 0.2], [ink, 0.08, 0.14], [ink, 0.05, 0.09], [away, 0.12, 0.2]];
    for (const [target, base, hover] of options) {
      const btn = mixToward(target, base);
      const hov = mixToward(target, hover);
      if (contrastRatio(ink, btn) >= 4.5 && contrastRatio(ink, hov) >= 4.5) {
        return { ink, btn, hov, border: mixToward(target, Math.min(0.3, hover + 0.08)) };
      }
    }
    return null;
  };
  const own = hexRgb(set['--tc-header-ink']);
  const fallback = hexRgb(readableInk(rgbHex(bg)));
  const out = (own && attempt(own)) || attempt(fallback) || { ink: fallback, btn: bg, hov: bg, border: mixToward(fallback, 0.3) };
  return {
    '--tc-hb-ink': rgbHex(out.ink),
    '--tc-hb-bg': rgbHex(out.btn),
    '--tc-hb-hover': rgbHex(out.hov),
    '--tc-hb-border': rgbHex(out.border),
    ...viewDotTokens(rgbHex(out.btn), rgbHex(out.hov))
  };
}

// Admin view's accent: Carbon purple or blue only (red, magenta, orange and yellow read as status), whichever stands out most.
const ADMIN_DOT_CHOICES = ['#A56EFF', '#8A3FFC', '#6929C4', '#4589FF', '#0F62FE'];

/**
 * The view switcher's Admin view icon for a header button color (and its hover): `--tc-hb-dot-ring` is white or
 * near-black, whichever contrasts more with the button (at least 3:1 non-text contrast on both), and colors the shield.
 * `--tc-hb-dot-admin` is a non-alarming purple or blue accent. User view hides the icon (its slot is kept); the label says the view.
 */
export function viewDotTokens(btnHex, hoverHex = btnHex) {
  const btn = hexRgb(btnHex);
  if (!btn) return {};
  const hov = hexRgb(hoverHex) || btn;
  const white = [255, 255, 255];
  const ink = [22, 22, 22];
  const worst = (c) => Math.min(contrastRatio(c, btn), contrastRatio(c, hov));
  const ring = worst(white) >= worst(ink) ? white : ink;
  const admin = ADMIN_DOT_CHOICES.map(hexRgb).sort((a, b) => contrastRatio(b, ring) - contrastRatio(a, ring))[0];
  return {
    '--tc-hb-dot-ring': rgbHex(ring),
    '--tc-hb-dot-admin': rgbHex(admin),
    '--tc-hb-dot-regular': ring === white ? '#8D8D8D' : '#6F6F6F'
  };
}

/** Contrast ratio of two #rrggbb colors (WCAG), for tests and checks. */
export function hexContrast(a, b) {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return x && y ? contrastRatio(x, y) : 0;
}


const TOKEN_KEY_RE = /^--tc-[a-z0-9-]{1,48}$/;
const TOKEN_VALUE_RE = /^[A-Za-z0-9#.,%()'" -]{1,120}$/;

/** Only well-formed custom properties with plain values (no ; { } < >), so the CSS can't break out of its rule. */
function safeEntries(set) {
  return Object.entries(set || {}).filter(([k, v]) => TOKEN_KEY_RE.test(k) && TOKEN_VALUE_RE.test(String(v)));
}

/** True when the light canvas is dark enough to need white text (the page then uses a dark color scheme). */
export function isDarkSurface(tokens) {
  const lightCanvas = tokens?.light?.['--tc-canvas'] || '#F4F5F7';
  return /^#[0-9a-fA-F]{6}$/.test(lightCanvas) && readableInk(lightCanvas) === '#FFFFFF';
}

/**
 * How the page is shown right now, from its live custom properties (`read('--tc-surface')`), so it covers the system
 * setting, always-light and always-dark themes, High contrast and custom colours alike: { theme: 'light' | 'dark',
 * contrast: 'high' | '' }. High contrast is the theme with the 4px focus ring (themeShared), or `moreContrast` (the
 * system asks for it). isDarkSurface() can't answer this: it only knows a theme's light set.
 */
export function shownAppearance(read, { moreContrast = false } = {}) {
  const get = (k) => String(read(k) || '').trim();
  const surface = [get('--tc-surface'), get('--tc-canvas')].find((v) => /^#[0-9a-f]{6}$/i.test(v)) || '#FFFFFF';
  return { theme: readableInk(surface) === '#FFFFFF' ? 'dark' : 'light', contrast: moreContrast || get('--tc-focus-width') === '4px' ? 'high' : '' };
}

/** The :root rules for a token set: light and shared, header button tints, and the dark scheme in a media query. */
export function designTokensCss(tokens) {
  if (!tokens) return '';
  const line = ([k, v]) => `  ${k}: ${v};`;
  const schemeLine = isDarkSurface(tokens) ? '  color-scheme: dark;\n' : '';
  const lightLines = safeEntries(tokens.light).map(line).join('\n');
  const sharedLines = safeEntries(tokens.shared).map(line).join('\n');
  const darkLines = safeEntries({ ...(tokens.dark || {}), ...headerButtonTokens(tokens.dark) }).map(line).join('\n');
  const headerLines = safeEntries(headerButtonTokens(tokens.light)).map(line).join('\n');
  return `:root {\n${schemeLine}${lightLines}\n${headerLines}\n${sharedLines}\n}\n@media (prefers-color-scheme: dark) {\n  :root {\n${darkLines}\n  }\n}`;
}
