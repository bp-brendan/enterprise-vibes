const REPO = 'https://github.com/bp-brendan/enterprise-vibes/blob';

/**
 * A page of this repo as it was in the running release (its `tc-vX.Y.Z` tag), so a link never opens a page that this
 * version doesn't have or that describes another one. `version` is what /healthz reports; until it's known, main.
 */
export function docsUrl(path, version = '') {
  return `${REPO}/${/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) ? `tc-v${version}` : 'main'}/${path}`;
}

export const ACCESS_GUIDE = 'docs/access-lifecycle.md';
