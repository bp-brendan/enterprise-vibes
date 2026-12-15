/**
 * Theme presets and the self-hosted font set, shared by the page (Customize previews) and the server (first paint,
 * validation, fleet policy). No DOM: plain data and functions.
 *
 * A theme is a full light and dark token set from the IBM Design Language palette. Picking one fills the tokens;
 * per-color tweaks go on top, and "Reset to theme" puts the theme's values back. Status colors keep their meaning
 * (red, yellow, green) in every theme. test/themes.test.js checks WCAG AA contrast for every theme in both modes.
 */

const STATUS_LIGHT = {
  '--tc-chip-new-bg': '#A7F0BA',
  '--tc-chip-new-ink': '#044317',
  '--tc-status-red-bg': '#FFD7D9',
  '--tc-status-red-border': '#DA1E28',
  '--tc-status-red-ink': '#750E13',
  '--tc-status-yellow-bg': '#FCF4D6',
  '--tc-status-yellow-border': '#F1C21B',
  '--tc-status-yellow-ink': '#684E00',
  '--tc-status-green-bg': '#DEFBE6',
  '--tc-status-green-border': '#24A148',
  '--tc-status-green-ink': '#044317'
};
const STATUS_DARK = {
  '--tc-chip-new-bg': '#044317',
  '--tc-chip-new-ink': '#DEFBE6',
  '--tc-status-red-bg': '#520408',
  '--tc-status-red-border': '#FA4D56',
  '--tc-status-red-ink': '#FFD7D9',
  '--tc-status-yellow-bg': '#483700',
  '--tc-status-yellow-border': '#F1C21B',
  '--tc-status-yellow-ink': '#FCF4D6',
  '--tc-status-green-bg': '#044317',
  '--tc-status-green-border': '#42BE65',
  '--tc-status-green-ink': '#DEFBE6'
};

/** One mode's tokens, in the order Customize lists them, plus the status set for a light or dark surface. */
function mode(darkSurface, [canvas, surface, subtle, border, ink, ink2, ctaBg, ctaInk, accent, headerBg, headerInk, focus]) {
  return {
    '--tc-canvas': canvas,
    '--tc-surface': surface,
    '--tc-surface-subtle': subtle,
    '--tc-border': border,
    '--tc-ink-primary': ink,
    '--tc-ink-secondary': ink2,
    '--tc-cta-bg': ctaBg,
    '--tc-cta-ink': ctaInk,
    '--tc-accent-blue': accent,
    '--tc-header-bg': headerBg,
    '--tc-header-ink': headerInk,
    '--tc-focus': focus,
    ...(darkSurface ? STATUS_DARK : STATUS_LIGHT)
  };
}

// Carbon Gray 100, the dark partner of the light Carbon themes (and Workplane's dark look before themes).
const G100 = ['#161616', '#262626', '#1F1F1F', '#393939', '#F4F4F4', '#C6C6C6', '#F4F4F4', '#161616', '#78A9FF', '#262626', '#F4F4F4', '#78A9FF'];
const G90 = ['#262626', '#393939', '#333333', '#525252', '#F4F4F4', '#E0E0E0', '#78A9FF', '#161616', '#78A9FF', '#161616', '#F4F4F4', '#FFFFFF'];

/** id → { name, highContrast?, preview, light, dark }. The first is the default. */
export const THEMES = {
  'carbon-white': {
    name: 'Carbon White',
    light: mode(false, ['#F4F5F7', '#FFFFFF', '#F7F8FA', '#E6E8EC', '#161616', '#525252', '#262626', '#FFFFFF', '#0F62FE', '#FFFFFF', '#161616', '#0F62FE']),
    dark: mode(true, G100)
  },
  'carbon-g10': {
    name: 'Carbon Gray 10',
    light: mode(false, ['#F4F4F4', '#FFFFFF', '#E8E8E8', '#C6C6C6', '#161616', '#474747', '#0F62FE', '#FFFFFF', '#0F62FE', '#FFFFFF', '#161616', '#0F62FE']),
    dark: mode(true, G90)
  },
  'carbon-g90': {
    name: 'Carbon Gray 90',
    light: mode(true, G90),
    dark: mode(true, G90)
  },
  'carbon-g100': {
    name: 'Carbon Gray 100',
    light: mode(true, G100),
    dark: mode(true, G100)
  },
  'high-contrast': {
    name: 'High contrast',
    highContrast: true,
    light: mode(false, ['#FFFFFF', '#FFFFFF', '#F4F4F4', '#525252', '#000000', '#393939', '#000000', '#FFFFFF', '#0043CE', '#000000', '#FFFFFF', '#0043CE']),
    dark: mode(true, ['#000000', '#161616', '#0B0B0B', '#A8A8A8', '#FFFFFF', '#E0E0E0', '#FFFFFF', '#000000', '#A6C8FF', '#000000', '#FFFFFF', '#FFFFFF'])
  },
  ocean: {
    name: 'Ocean',
    light: mode(false, ['#EDF5FF', '#FFFFFF', '#F4F7FC', '#D0E2FF', '#161616', '#525252', '#0F62FE', '#FFFFFF', '#0F62FE', '#002D9C', '#FFFFFF', '#0043CE']),
    dark: mode(true, ['#001141', '#001D6C', '#00184F', '#0043CE', '#F4F4F4', '#C6C6C6', '#78A9FF', '#001141', '#A6C8FF', '#001141', '#FFFFFF', '#A6C8FF'])
  },
  forest: {
    name: 'Forest',
    light: mode(false, ['#EFF5F4', '#FFFFFF', '#E4EEEC', '#C2D9D6', '#161616', '#43474B', '#0E6027', '#FFFFFF', '#005D5D', '#004144', '#FFFFFF', '#005D5D']),
    dark: mode(true, ['#081A1C', '#022B30', '#04211F', '#005D5D', '#F4F4F4', '#C6C6C6', '#42BE65', '#071908', '#3DDBD9', '#081A1C', '#FFFFFF', '#3DDBD9'])
  },
  dusk: {
    name: 'Dusk',
    light: mode(false, ['#F6F2FF', '#FFFFFF', '#F6F2FF', '#E8DAFF', '#161616', '#525252', '#6929C4', '#FFFFFF', '#8A3FFC', '#31135E', '#FFFFFF', '#8A3FFC']),
    dark: mode(true, ['#1C0F30', '#31135E', '#261142', '#491D8B', '#F4F4F4', '#C6C6C6', '#BE95FF', '#1C0F30', '#D4BBFF', '#1C0F30', '#FFFFFF', '#D4BBFF'])
  },
  sand: {
    name: 'Sand',
    light: mode(false, ['#F7F3F2', '#FFFFFF', '#F2EDEC', '#E5E0DF', '#171414', '#4D4848', '#272525', '#FFFFFF', '#8A3800', '#3C3838', '#FFFFFF', '#8A3800']),
    dark: mode(true, ['#171414', '#272525', '#1F1C1C', '#3C3838', '#F7F3F2', '#CAC5C4', '#F7F3F2', '#171414', '#FF832B', '#272525', '#F7F3F2', '#FF832B'])
  }
};
export const THEME_IDS = Object.keys(THEMES);
export const DEFAULT_THEME = 'carbon-white';

/** Shared (mode-independent) tokens a theme sets: a thick focus ring (WCAG 2.4.13), thicker in High contrast. */
export function themeShared(id) {
  return { '--tc-focus-width': THEMES[id]?.highContrast ? '4px' : '3px' };
}

/** A theme's full token set (fresh copies), or the default theme's for an unknown id. */
export function themeTokens(id) {
  const t = THEMES[id] || THEMES[DEFAULT_THEME];
  return { light: { ...t.light }, dark: { ...t.dark } };
}

/**
 * The text pairs that must reach WCAG AA (4.5:1) and the UI pairs that must reach 3:1, as [foreground, background]
 * token names. High-contrast themes also need visible borders.
 */
export const TEXT_PAIRS = [
  ['--tc-ink-primary', '--tc-canvas'],
  ['--tc-ink-primary', '--tc-surface'],
  ['--tc-ink-primary', '--tc-surface-subtle'],
  ['--tc-ink-secondary', '--tc-canvas'],
  ['--tc-ink-secondary', '--tc-surface'],
  ['--tc-ink-secondary', '--tc-surface-subtle'],
  ['--tc-accent-blue', '--tc-canvas'],
  ['--tc-accent-blue', '--tc-surface'],
  ['--tc-cta-ink', '--tc-cta-bg'],
  ['--tc-header-ink', '--tc-header-bg'],
  ['--tc-chip-new-ink', '--tc-chip-new-bg'],
  ['--tc-status-red-ink', '--tc-status-red-bg'],
  ['--tc-status-yellow-ink', '--tc-status-yellow-bg'],
  ['--tc-status-green-ink', '--tc-status-green-bg']
];
export const UI_PAIRS = [
  ['--tc-focus', '--tc-canvas'],
  ['--tc-focus', '--tc-surface'],
  ['--tc-cta-bg', '--tc-surface']
];
/** Body text: held to WCAG 1.4.6 Enhanced (7:1) in every theme, light and dark. */
export const BODY_TEXT_PAIRS = TEXT_PAIRS.filter(([fg]) => fg === '--tc-ink-primary' || fg === '--tc-ink-secondary');
/**
 * Pairs that stay at AA (4.5:1) in the default themes because 7:1 would change the brand: the Carbon blue accent
 * (links) and the blue CTA. High contrast meets 7:1 for every pair. docs/accessibility.md lists these as exceptions.
 */
export const ENHANCED_CONTRAST_EXCEPTIONS = ['--tc-accent-blue', '--tc-cta-ink'];
export const HIGH_CONTRAST_UI_PAIRS = [
  ['--tc-border', '--tc-surface'],
  ['--tc-border', '--tc-canvas']
];

/* Fonts: self-hosted .woff2 (latin subset) under public/fonts/<id>/, each family with its SIL OFL 1.1 licence. */
export const FONTS = {
  'plex-sans': { name: 'IBM Plex Sans', xHeight: 0.516, roles: ['text', 'headings'], weights: [400, 500, 600], fallback: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
  'plex-serif': { name: 'IBM Plex Serif', xHeight: 0.516, roles: ['text', 'headings'], weights: [400, 500, 600], fallback: "Georgia, 'Times New Roman', serif", thinAtSmallSizes: true },
  inter: { name: 'Inter', xHeight: 0.546, roles: ['text', 'headings'], weights: [400, 500, 600], fallback: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
  'source-sans-3': { name: 'Source Sans 3', xHeight: 0.486, roles: ['text', 'headings'], weights: [400, 500, 600], fallback: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", thinAtSmallSizes: true },
  atkinson: { name: 'Atkinson Hyperlegible', xHeight: 0.52, roles: ['text', 'headings'], weights: [400, 700], fallback: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
  'plex-mono': { name: 'IBM Plex Mono', xHeight: 0.516, roles: ['code'], weights: [400, 500, 600], fallback: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
  'jetbrains-mono': { name: 'JetBrains Mono', xHeight: 0.55, roles: ['code'], weights: [400, 500, 600], fallback: 'ui-monospace, SFMono-Regular, Menlo, monospace' }
};
export const FONT_IDS = Object.keys(FONTS);
export const FONT_ROLES = ['text', 'headings', 'code'];
export const DEFAULT_FONTS = Object.freeze({ text: 'plex-sans', headings: 'plex-sans', code: 'plex-mono' });
export const fontsForRole = (role) => FONT_IDS.filter((id) => FONTS[id].roles.includes(role));

/** { text, headings, code } with known fonts allowed in each role; anything else falls back to Plex. */
export function normalizeFonts(raw) {
  const out = {};
  for (const role of FONT_ROLES) {
    const id = raw && typeof raw === 'object' ? raw[role] : undefined;
    out[role] = FONTS[id]?.roles.includes(role) ? id : DEFAULT_FONTS[role];
  }
  return out;
}

const stack = (id) => `'${FONTS[id].name}', ${FONTS[id].fallback}`;
const fontUrl = (id, weight) => `fonts/${id}/${weight}.woff2`;
/** The weight each role uses most: body text regular, headings semibold (bold where 600 isn't shipped). */
const roleWeight = (id, role) => (role === 'headings' ? (FONTS[id].weights.includes(600) ? 600 : Math.max(...FONTS[id].weights)) : 400);

/** @font-face rules for only the chosen families (font-display: swap), then the three font variables. */
export function fontCss(raw) {
  const fonts = normalizeFonts(raw);
  const faces = [...new Set(Object.values(fonts))].flatMap((id) =>
    FONTS[id].weights.map((w) => {
      const adj = fontAdjustments(id).sizeAdjust;
      return `@font-face { font-family: '${FONTS[id].name}'; font-style: normal; font-weight: ${w}; font-display: swap;${adj !== 100 ? ` size-adjust: ${adj}%;` : ''} src: url('${fontUrl(id, w)}') format('woff2'); }`;
    })
  );
  const text = fontAdjustments(fonts.text);
  return `${faces.join('\n')}\n:root {\n  --tc-font-sans: ${stack(fonts.text)};\n  --tc-font-heading: ${stack(fonts.headings)};\n  --tc-font-mono: ${stack(fonts.code)};\n  --tc-font-text-weight: ${text.bodyWeight};\n}`;
}

/** The files to preload for first paint: body text regular and the headings weight. */
export function fontPreloads(raw) {
  const fonts = normalizeFonts(raw);
  return [...new Set([fontUrl(fonts.text, 400), fontUrl(fonts.headings, roleWeight(fonts.headings, 'headings'))])];
}

/*
 * Readable by default, no warnings: each family is scaled so its x-height matches IBM Plex Sans (Workplane's sizes are
 * set for Plex), never shrunk, and families with thin strokes at small sizes get 4% more and a 500 body weight where
 * shipped. Body weight is never under 400. Applied with the @font-face size-adjust descriptor, so every size, the live
 * preview included, renders the adjusted result.
 */
export const REFERENCE_X_HEIGHT = 0.516;
export function fontAdjustments(id) {
  const f = FONTS[id] || FONTS['plex-sans'];
  const thin = Boolean(f.thinAtSmallSizes);
  const scale = Math.max(1, REFERENCE_X_HEIGHT / (f.xHeight || REFERENCE_X_HEIGHT)) * (thin ? 1.04 : 1);
  return { sizeAdjust: Math.round(scale * 100), bodyWeight: thin && f.weights.includes(500) ? 500 : 400 };
}

/** The size text set at `px` reads like in IBM Plex Sans, after the adjustment (x-height equivalent). */
export function effectiveTextPx(px, id) {
  const f = FONTS[id] || FONTS['plex-sans'];
  return (px * fontAdjustments(id).sizeAdjust * (f.xHeight || REFERENCE_X_HEIGHT)) / (100 * REFERENCE_X_HEIGHT);
}

/** The line under Ask's title on Home until an Admin changes it (console.json assistant.subtitle). */
export const DEFAULT_ASK_SUBTITLE = 'How can I help your team today?';
