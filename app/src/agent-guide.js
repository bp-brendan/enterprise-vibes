import { CARBON_VERSION } from './carbon/manifest.js';
import { DEPLOY_DAILY_LIMIT, DEPLOY_KEY_TTL_DAYS, MAX_ACTIVE_DEPLOY_KEYS } from './deploy.js';
import { ALLOWED_EXTENSIONS, MAX_UNCOMPRESSED_BYTES, MAX_UPLOAD_BODY_BYTES, MAX_ZIP_FILES } from './zip.js';

const MB = 1024 * 1024;
const EXTENSIONS_TEXT = Array.from(ALLOWED_EXTENSIONS).join(', ');
const LIMITS_TEXT = `max upload request ${MAX_UPLOAD_BODY_BYTES / MB} MB; ZIP bundles up to ${MAX_ZIP_FILES} files and ${MAX_UNCOMPRESSED_BYTES / MB} MB extracted`;

function trimOrigin(value) {
  return String(value || '').replace(/\/+$/, '');
}

function siteBaseFor(config, origin) {
  return trimOrigin(config.siteOrigin) || origin;
}

const byPasskey = (config) => config.signinMethod === 'passkey';

function shareModeText(config) {
  switch (config.shareMode) {
    case 'public':
      return 'public — the site is open to everyone at the hosted site URL; share links also work';
    case 'private':
      return 'private — only the owner can see the site (via short-lived preview links); sharing is off';
    case 'users':
      return `users — the site address is for signed-in people only: the owner and colleagues the owner invited ${byPasskey(config) ? '(they sign in with a passkey, created with a one-time invite link)' : 'by email (they sign in with App ID)'}; share links also work`;
    default:
      return 'link — the site is only reachable through revocable share links created in the studio';
  }
}

function hostedSiteLine(config, origin) {
  const siteBase = siteBaseFor(config, origin);
  if (config.shareMode === 'public') return `${siteBase}/`;
  if (config.shareMode === 'users') return `${siteBase}/ (sign-in required: the owner and invited colleagues; share links also work)`;
  return `${siteBase}/s/<share-token>/ (share links only; create them in Studio → ⋮ → Share)`;
}

const CARBON_TOOLS_TEXT =
  '`list_carbon_components`, `get_carbon_component(name)` (rules, attributes, canonical snippet), `validate_carbon(html)`, `list_carbon_templates`, `get_carbon_template(name)`';

/** Design-system section shared by AGENTS.md, the IBM Bob skill and llms.txt. */
function carbonSection(config, heading = '##') {
  const on = config.designSystem === 'carbon';
  const enforcement = on ? config.designEnforcement || 'report' : 'off';
  const assets = `<link rel="stylesheet" href="/_carbon/${CARBON_VERSION}/carbon.css" /> + <script type="module" src="/_carbon/${CARBON_VERSION}/carbon.js"></script>`;
  if (!on) {
    return `${heading} Design System
- Design system mode is off (\`design_system = none\`): HTML writes are not design-checked.
- Carbon Design System v${CARBON_VERSION} (Carbon Web Components) is still vendored at /_carbon/${CARBON_VERSION}/ and the Carbon MCP tools work: ${CARBON_TOOLS_TEXT}.
`;
  }
  const effect =
    enforcement === 'enforce'
      ? 'writes with any error are REJECTED (HTTP 422 / MCP error) with the violation list, and nothing is saved'
      : enforcement === 'report'
        ? 'writes are saved and the response includes a `designReport` with violations to fix'
        : 'checks are turned off (`design_enforcement = off`), but generated UI should still follow Carbon';
  return `${heading} Design System: IBM Carbon (enforcement: ${enforcement})
This studio builds UIs with the **Carbon Design System v${CARBON_VERSION}** (Carbon Web Components, \`cds-*\` tags). Every HTML write (REST, MCP \`write_file\`/\`upload_bundle\`, studio, AI) is validated: ${effect}.
1. Before building UI, call ${CARBON_TOOLS_TEXT}. Use the right component for the job (e.g. data table for tabular data, modal for confirmations), compose families exactly as their cards show, and set required labels (\`label\`, \`label-text\`, \`title-text\`, \`legend-text\`, \`aria-label\`).
2. Every page loads Carbon from the studio (root-absolute, works under share links): \`${assets}\`. Never use a CDN copy.
3. Use cds-* components instead of raw button/input/select/textarea/table/dialog; Carbon CSS grid classes for layout; Carbon tokens (\`var(--cds-…)\`) and IBM Plex Sans for styling; no inline styles that restyle cds-* components.
4. Run \`validate_carbon\` (or \`POST /api/carbon/validate\` with \`{"html": "..."}\`) before writing, then fix every error it reports.
`;
}

/** Responsive rules for generated pages, shared by AGENTS.md, the IBM Bob skill and llms.txt. */
export const RESPONSIVE_RULES = [
  'Every page must work on a phone (360 px), a tablet (768 px) and a desktop: include `<meta name="viewport" content="width=device-width, initial-scale=1">`.',
  'Use fluid layouts (CSS grid / flexbox, `max-width` with percentages, `minmax()`); never give `body`, `main` or page containers a fixed width over 480 px.',
  'Stack columns on narrow screens with media queries (or the Carbon grid breakpoints in Carbon mode); no horizontal page scrolling.',
  'Images and media get `max-width: 100%; height: auto`; wide tables scroll inside their own container (`overflow-x: auto`).',
  'Touch targets are at least 44 x 44 px; body text is at least 16 px.'
];

function responsiveSection(heading = '##') {
  return `${heading} Responsive pages (required)
${RESPONSIVE_RULES.map((r, i) => `${i + 1}. ${r}`).join('\n')}
The studio flags a missing viewport tag or a fixed-width body/main/container over 480 px on save (an error in Carbon enforce mode, a warning otherwise). Check pages with the preview's phone/tablet/desktop toggle.
`;
}

const DATA_TOOLS_TEXT = '`data_list_collections`, `data_query(collection, where?, sort?, order?, limit?, bookmark?)`, `data_put_rules(collection, access, editOthers?)`';

/** How to build a site of several pages, shared by AGENTS.md, the IBM Bob skill and llms.txt. */
const SHARED_PARTS_TEXT = 'Give every page the same header, menu and footer markup (mark the current page with `aria-current="page"`) and one shared `styles.css` for colours, fonts and spacing. The studio\'s AI builder then changes them on all pages with one small request; a page whose own version differs too much is left alone. To change several files as one version, all or none: `PUT /api/site/files` with `{"files":[{"path","content","baseSha"?}],"summary"}` (`content: null` deletes a file).';

/** Vibes Data section (only when the deployment has it). */
function dataSection(config, heading = '##') {
  if (!config.dataEnabled) return '';
  return `${heading} Vibes Data (saved data for your tools)
Hosted pages can store JSON documents in **collections**, served by the site itself at \`_data/\`.
1. Load the client with a RELATIVE path, so it works at the site root and under share links: \`<script src="_data/client.js"></script>\` (from a page one folder down: \`../_data/client.js\`). In Carbon mode load it after the Carbon assets.
2. API: \`vibesData.list(c, {where, sort, order, limit, bookmark})\` -> \`{items, bookmark}\`, \`get(c, id)\`, \`create(c, fields)\`, \`update(c, id, fields)\` (merge; null removes a field), \`remove(c, id)\`, \`me()\` -> \`{signedIn, email, role}\`, \`signIn()\`, \`signOut()\`. Errors carry \`.status\` (401 sign in, 403 not allowed, 404, 409, 413, 429).
3. Raw HTTP (same origin only, JSON only): \`GET _data/<c>\`, \`POST _data/<c>\`, \`POST _data/<c>/_query\` with \`{"where":{"field":"value"},"sort":"_created|_updated","order":"asc|desc","limit":1-100,"bookmark":"..."}\`, \`GET|PATCH|DELETE _data/<c>/<id>\`, \`GET _data/me\`.
4. A collection exists only once it has a rule. Rules: \`private\` (owner only), \`users-read\` (signed-in colleagues read), \`users-write\` (colleagues read all, add, and edit/delete their own; \`editOthers\` lets them edit any), \`submit-only\` (anyone who can open the page adds; colleagues see only their own), \`public-read\` (anyone who can open the page reads). Set them with ${DATA_TOOLS_TEXT} or the studio's Data panel. Agent tokens cannot set \`public-read\`.
5. The server sets \`_id\`, \`_owner\` (the signed-in email; hidden from anonymous visitors), \`_created\` and \`_updated\`. Field names start with a letter (letters, digits, \`_\`, \`-\`); at most 100 fields and 64 KB per document; filters are equality on top-level fields only.
6. Always render data with \`textContent\` (never \`innerHTML\`): documents are written by other people.
`;
}

/** Cold-start guidance (scale to zero), shared by AGENTS.md, the IBM Bob skill, llms.txt and MCP. */
export const WAKE_UP_TEXT = 'The studio and site scale to zero when idle. The first request after a quiet spell can take 10–30 seconds, and IBM Cloud Code Engine may answer `500` (often "activator request timeout"), `502` or `503` while the app starts. That means "waking up", not "broken": retry with backoff (about 2, 5, 10, 20 seconds) for up to ~60 seconds before reporting an error. The owner can keep the site warm with the `site_keep_warm` input (leaves the free tier).';

function wakeUpSection(heading = '##') {
  return `${heading} Waking up after idle
- ${WAKE_UP_TEXT}
`;
}

function cspLine(config) {
  return config.siteCspMode === 'strict'
    ? '- Hosted pages run under a **strict** Content-Security-Policy: scripts must be same-origin files (`<script src="app.js">`, `/_carbon/…`, `_data/client.js`). Inline `<script>` blocks, inline event handlers (`onclick=`) and third-party script hosts are blocked; put code in `.js` files and vendor libraries into the site.\n'
    : '';
}

/** Deploy from a repo (deploy keys + public-repo webhook), shared by AGENTS.md, the IBM Bob skill and llms.txt. */
function deploySection(origin, heading = '##') {
  return `${heading} Deploy from a repo (CI)
Publish on every push instead of editing live. The owner opens **Studio → ⋮ → Upload → Connect a repo**:
1. **Private or public repos, any build:** create a deploy key (\`ev_deploy_…\`, ${DEPLOY_KEY_TTL_DAYS.join('/')} days, at most ${MAX_ACTIVE_DEPLOY_KEYS} active), store it as the CI secret \`CLUBHOUSE_DEPLOY_KEY\`, and commit the generated \`.github/workflows/deploy-to-clubhouse.yml\` (set \`OUTPUT_DIR\` and uncomment the build step if the site is built).
2. **Public GitHub repos without a build:** "Watch a public GitHub repo" gives a webhook payload URL (${origin}/api/hooks/github) and secret; each push to the branch publishes that exact commit.
- A deploy key may ONLY \`POST ${origin}/api/site/upload\` (\`{"fileName":"site.zip","dataBase64":"…","commit":"<sha>","ref":"main","repo":"owner/name"}\`) and \`GET ${origin}/api/site/versions\`; everything else (MCP included) is 403. Snapshots are labelled "Deployed from <repo>@<sha7> (<ref>)".
- Each deploy replaces the whole site. Limits: 1 deploy a minute per key, ${DEPLOY_DAILY_LIMIT} a day per studio (429 + Retry-After). Errors are JSON \`{ ok:false, code, error, errors:[…] }\`; in Carbon enforce mode a failing deploy is 422 with \`errors[]\` of \`{ path, line, rule, message, fix }\` and nothing is published.
- If the user's site lives in a repo with this workflow, change the repo and push rather than writing to the live site (the next deploy would overwrite your edit). Never put a deploy key in files or commits.
`;
}

export function buildMcpClientConfig(baseUrl, tokenPlaceholder = '<YOUR_AGENT_TOKEN>') {
  const origin = trimOrigin(baseUrl);
  return {
    mcpServers: {
      'enterprise-vibes': {
        type: 'streamable-http',
        url: `${origin}/api/mcp`,
        headers: {
          Authorization: `Bearer ${tokenPlaceholder}`
        }
      }
    }
  };
}

export function buildBobSkillMarkdown(config, baseUrl, posture = null) {
  const origin = trimOrigin(baseUrl);
  const projectUrl =
    posture?.managementPlane?.consoleUrl ||
    (config.projectId ? `https://cloud.ibm.com/projects/${config.projectId}` : 'https://cloud.ibm.com/projects');
  const cosBucket = config.cosBucket || posture?.storage?.cosBucket || 'local-dev-store';

  return `---
name: enterprise-vibes-clubhouse
description: Build, publish, preview, and roll back static web sites on IBM Cloud Enterprise Vibes Clubhouse via Streamable HTTP MCP or REST.
---

# Enterprise Vibes Clubhouse — IBM Bob Live Skill

Use this skill when connecting **IBM Bob** to your live Enterprise Vibes Clubhouse workspace on IBM Cloud (zero secrets embedded).

## Live Deployment Coordinates
- **Studio UI:** ${origin}/studio
- **Hosted Static Site (separate origin):** ${hostedSiteLine(config, origin)}
- **Share mode:** ${shareModeText(config)}
- **Streamable HTTP MCP Endpoint:** ${origin}/api/mcp
- **Storage Backend:** ${(posture?.storage?.mode || config.storageMode || 'local').toUpperCase()} (${cosBucket})
- **Management Plane (IBM Cloud Projects):** ${projectUrl}

## Quick Setup in \`.bob/mcp.json\`
Place a \`ev_agent_...\` token minted inside **Studio → Work with AI → Agent Connect** into \`.bob/mcp.json\` (or \`~/.bob/settings/mcp.json\`):

\`\`\`json
${JSON.stringify(buildMcpClientConfig(origin), null, 2)}
\`\`\`

## MCP Tools Available
- \`list_files\` / \`read_file\` — inspect live HTML, CSS, JS, and static assets.
- \`write_file\` / \`upload_bundle\` / \`delete_file\` — publish updates to the hosted site with automatic snapshot versioning (responses include a 2-hour owner preview URL).
- \`list_versions\` / \`restore_version\` — roll back across the last 15 versions plus any the owner pinned; pass \`path\` to restore one file.
- \`get_posture\` — inspect IAM Trusted Profile, CBR mode, share mode, storage, and watsonx.ai quota.
- ${CARBON_TOOLS_TEXT} — Carbon Design System component cards, validator and starter templates.
${config.dataEnabled ? `- ${DATA_TOOLS_TEXT} — Vibes Data collections, queries and access rules.\n` : ''}
${carbonSection(config)}
${responsiveSection()}
${dataSection(config)}
${deploySection(origin)}
${wakeUpSection()}
## Static & Security Guardrails
- Keep \`index.html\` as the root entry point; assets must be strictly static/client-side (${LIMITS_TEXT}).
${cspLine(config)}- Use relative asset paths (\`app.css\`, not \`/app.css\`) so pages work under share links (\`/s/<token>/\`).
- ${SHARED_PARTS_TEXT}
- Agent tokens cannot create or revoke share links, mint tokens, or spend the watsonx.ai allowance.
- Never commit or echo \`ev_agent_...\` tokens inside hosted site files or git commits.
- Apply infrastructure/config changes through IBM Cloud Projects (${projectUrl}), not manual console edits.
`;
}

export function buildLlmsTxt(config, baseUrl) {
  const origin = trimOrigin(baseUrl);
  return `# Enterprise Vibes Clubhouse

> Deployed single-user vibe coding studio and static web host on IBM Cloud Code Engine, managed by IBM Cloud Projects.

## Live URLs
- Vibe Coding Studio: ${origin}/studio
- Hosted Static Site (served from its own origin, isolated from the studio): ${hostedSiteLine(config, origin)}
- Personalized Agent Guide (auth required): ${origin}/api/agent-guide
- HTTP MCP Endpoint (Bearer Agent Token required): ${origin}/api/mcp

## Sharing
- Share mode: ${shareModeText(config)}.
- Site links look like <site-origin>/s/<token>/ ; Revibe links (${origin}/revibe/<token>) show the site with its source and a remix bundle.
- Share links expire (1, 7, 30 or 90 days) and can be revoked by the owner at any time.

## Hosting Rules
- Strictly static web assets (entry point: index.html). Clean URLs: /about serves about.html.
- Allowed extensions: ${EXTENSIONS_TEXT}.
- Limits: ${LIMITS_TEXT}; a single wrapper directory in a ZIP is stripped automatically.
- Use relative asset paths so pages also work under share links.
- ${SHARED_PARTS_TEXT}
- Up to 15 rollback snapshots are stored automatically.
${cspLine(config)}
## Connecting IBM Bob or Any AI Coding Agent
1. Open ${origin}/studio and sign in as the deploying owner${byPasskey(config) ? ' with your passkey' : ''}.
2. Open "Work with AI" → "Agent Connect" in the studio header and click "Generate prompt" to mint a revocable Bearer token (off by default) inside a ready-to-paste prompt; "Advanced" there downloads the personalized AGENTS.md, IBM Bob Skill (.bob/skills/enterprise-vibes-clubhouse/SKILL.md) or .bob/mcp.json config.
3. Configure IBM Bob (.bob/mcp.json) or any MCP client with "type": "streamable-http", URL ${origin}/api/mcp, and header "Authorization: Bearer <YOUR_AGENT_TOKEN>".

## MCP Tools Exposed by /api/mcp
- list_files: List workspace files and metadata.
- read_file: Read text content of a workspace file (defaults to index.html).
- write_file: Create or update a workspace file and create a snapshot.
- delete_file: Delete a non-entry file.
- upload_bundle: Upload base64 .html, .zip, or static asset.
- list_versions: List rollback versions (the last 15 plus pinned ones), with who made each change.
- restore_version: Restore a version by versionId, or only one file from it with path.
- get_posture: Inspect IBM Cloud security posture, storage mode, share mode, and watsonx token meter.
- get_agent_guide: Retrieve this deployment's personalized AGENTS.md and MCP config snippet.
- list_carbon_components / get_carbon_component / validate_carbon / list_carbon_templates / get_carbon_template: Carbon Design System cards, validator and starter pages.
${config.dataEnabled ? '- data_list_collections / data_query / data_put_rules: Vibes Data collections, queries and access rules.\n' : ''}
${carbonSection(config)}
${responsiveSection()}
${dataSection(config)}
${deploySection(origin)}
${wakeUpSection()}
## Security & Management Plane Notes
- Agent tokens are disabled by default (0 active tokens), SHA-256 hashed at rest, capped at 5 active tokens, and revocable in one click.
- Deploy keys (ev_deploy_…) are owner-created, SHA-256 hashed, capped at 5 active, and limited to POST /api/site/upload and GET /api/site/versions.
- Bearer agent tokens cannot manage tokens (/api/agent/tokens*), manage share links (/api/share*), or spend the owner's watsonx.ai free token quota (/api/vibe).
- Browser requests that change data must be same-origin JSON requests.
- Infrastructure changes must be applied through IBM Cloud Projects, not console edits.
`;
}

export function buildAgentGuideMarkdown(config, baseUrl, posture = null) {
  const origin = trimOrigin(baseUrl);
  const mcpConfig = buildMcpClientConfig(origin);
  const projectUrl =
    posture?.managementPlane?.consoleUrl ||
    (config.projectId ? `https://cloud.ibm.com/projects/${config.projectId}` : 'https://cloud.ibm.com/projects');
  const cosBucket = config.cosBucket || posture?.storage?.cosBucket || 'local-dev-store';
  const storageMode = posture?.storage?.mode || config.storageMode || 'local';
  const cbrMode = config.cbrEnforcementMode || 'report';
  const wxModel = config.watsonxModelId || 'ibm/granite-4-h-small';

  return `# AGENTS.md — Enterprise Vibes Clubhouse Live Workspace Guide

This guide was generated dynamically for your deployed **Enterprise Vibes Clubhouse** instance (zero secrets included).

## Live Deployment Coordinates
- **Studio URL:** ${origin}/studio
- **Hosted Site URL (separate origin):** ${hostedSiteLine(config, origin)}
- **Share mode:** ${shareModeText(config)}
- **Public Agent Discovery (\`llms.txt\`):** ${origin}/llms.txt
- **HTTP MCP Endpoint:** ${origin}/api/mcp
- **IBM Cloud Region:** ${config.region || 'us-south'}
- **Management Plane:** IBM Cloud Projects (${config.projectEnvironment || 'production'}) — ${projectUrl}
- **Storage Backend:** ${storageMode.toUpperCase()} (${cosBucket})
- **CBR Mode:** ${cbrMode === 'off' ? 'off (no network rule in this deployment)' : cbrMode}
- **watsonx.ai Model:** ${wxModel} (${config.watsonxEnabled ? 'enabled' : 'disabled'})

## Static Hosting Rules
1. Maintain \`index.html\` as the live site entry point. Clean URLs work (\`/about\` serves \`about.html\`).
2. Keep assets purely client-side/static (${EXTENSIONS_TEXT}). No server runtime code.
3. Limits: ${LIMITS_TEXT}; single top-level wrapper folders are auto-stripped.
4. Use relative asset paths (\`app.css\`, not \`/app.css\`) so pages work under share links (\`/s/<token>/\`).
5. Every edit creates a version (the last 15 are kept, plus any the owner pins) so changes can always be rolled back, whole or one file at a time.
6. Sites with several pages: ${SHARED_PARTS_TEXT}
7. \`GET /api/site\` returns \`siteUrl\`, a 2-hour preview URL for checking your changes. With an agent token it opens every page and can read saved data, but not add, change or delete items.
${cspLine(config)}
${carbonSection(config)}
${responsiveSection()}
${dataSection(config)}
${deploySection(origin)}
## Day-2 Infrastructure Rule
Do **not** manually alter Code Engine env vars, Trusted Profiles, COS buckets, or CBR rules outside IBM Cloud Projects. Always update configuration inputs in IBM Cloud Projects (${projectUrl}) so Schematics validation and drift detection remain clean.

## Direct MCP Configuration (IBM Bob / IDE / CLI)
Generate an opt-in Bearer token inside **Studio → Work with AI → Agent Connect** (or save this directly to \`.bob/mcp.json\` for IBM Bob):

\`\`\`json
${JSON.stringify(mcpConfig, null, 2)}
\`\`\`

## Direct REST API Quick Examples
\`\`\`bash
export EV_TOKEN="<YOUR_AGENT_TOKEN>"

# Inspect live files
curl -sS -H "Authorization: Bearer $EV_TOKEN" "${origin}/api/site"

# Update index.html directly (JSON content type is required)
curl -sS -X PUT -H "Authorization: Bearer $EV_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"path":"index.html","content":"<!doctype html><html><body><h1>Updated by Agent</h1></body></html>","summary":"Agent update"}' \\
  "${origin}/api/site/file"

# Download any live file as raw bytes (images and fonts too), e.g. for a backup or round trip
curl -sS -H "Authorization: Bearer $EV_TOKEN" -o hero.png "${origin}/api/site/file?path=assets/hero.png"

# Inspect security posture
curl -sS -H "Authorization: Bearer $EV_TOKEN" "${origin}/api/posture"
\`\`\`

**What an agent token can do:** read the site (\`GET /api/site\`, \`GET /api/site/file?path=…\`), write and delete files (\`PUT\`/\`DELETE /api/site/file\`, or several in one version with \`PUT /api/site/files\`), upload an HTML file or ZIP (\`POST /api/site/upload\`), export, list/restore/pin versions, read posture, and use the MCP tools. **It cannot** create or revoke share links (\`/api/share*\`), manage agent tokens, deploy keys or repo connections, manage People, Vibes Data or studio ownership, or use the watsonx.ai assistant (\`/api/vibe\`). A deploy key (\`ev_deploy_…\`) is narrower still: only \`POST /api/site/upload\` and \`GET /api/site/versions\`.

**Waking up:** ${WAKE_UP_TEXT}
`;
}
