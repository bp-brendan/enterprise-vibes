import { DEFAULT_THEME, FONTS, normalizeFonts, THEMES } from '../public/themes.js';
import { buildTeamContextMd } from './context.js';

function cleanOrigin(baseUrl) {
  return String(baseUrl || '').replace(/\/+$/, '');
}

export function buildAgentsMd({ baseUrl, config, consoleConfig, notes, enabledSkills = [], repo = null, context = null }) {
  const origin = cleanOrigin(baseUrl);
  const title = consoleConfig?.title || config?.teamName || 'Teamspace';
  const assistantName = consoleConfig?.assistantName || 'Teamspace';
  const skillNames = enabledSkills.map((s) => s.name);

  return [
    `# ${title} — AGENTS.md`,
    '',
    `> Workspace AI Assistant: **${assistantName}** · Region: \`${config?.region || 'us-south'}\``,
    '',
    '## 1. Shared team notes (Read & Heed First)',
    '',
    notes?.title ? `### ${notes.title}` : '',
    notes?.markdown
      ? (notes.markdown.length > 4000 ? `${notes.markdown.slice(0, 4000).trimEnd()}…\n\n_(Truncated; the \`get_team_notes\` MCP tool has the full text.)_` : notes.markdown)
      : '_No team notes yet._',
    notes?.updatedBy ? `_Last edited by ${notes.updatedBy}_` : '',
    '',
    '## 2. Connect via MCP',
    '',
    `- **Endpoint:** \`${origin}/mcp\` (transport: \`streamable-http\`, JSON-RPC 2.0 \`POST\`)`,
    `- **Auth:** ${config?.demoMode ? 'Open locally in `DEMO_MODE=true`; in production pass `Authorization: Bearer ${TEAMSPACE_MCP_TOKEN}`' : '`Authorization: Bearer ${TEAMSPACE_MCP_TOKEN}`: keep the key in the `TEAMSPACE_MCP_TOKEN` environment variable, never in a file (Work with AI → Connect shows it once)'}`,
    ...(config?.demoMode || consoleConfig?.mcpOauthEnabled === false ? [] : ['- **OAuth sign-in (coding agents):** add the endpoint with no header; the client discovers sign-in from the 401 (`/.well-known/oauth-protected-resource`), opens Teamspace sign-in and consent, and keeps short-lived tokens itself.']),
    ...(config?.demoMode ? [] : MCP_TOKEN_CLIENT_NOTES.map(([client, note]) => `  - ${client}: ${note}`)),
    `- **Agent Kit bundle:** \`GET ${origin}/api/agent-kit.zip\``,
    `- **Discovery:** \`${origin}/.well-known/llms.txt\``,
    '',
    '### Available MCP Tools (Read-Only Scoped)',
    '- `list_projects_and_exports` — Active IBM Cloud Projects, statuses, and exported outputs',
    '- `get_project_outputs` — Detailed outputs and pinned keys for a single project',
    '- `list_team_catalog` — Team Private Catalog & curated IBM Cloud Deployable Architectures',
    '- `list_team_apps_and_shortcuts` — Team app launcher links and shortcuts',
    '- `list_team_skills` — Enabled team skills (`SKILL.md` summaries)',
    '- `get_team_skill` — Full Markdown instructions for a skill',
    '- `get_team_notes` — Live Shared team notes',
    '- `get_urgent_status` — Urgent status pulse across team projects, IBM Cloud notices, and custom app status feeds',
    '- `get_team_repo` — The GitHub repo holding this Teamspace configuration as code, its sync mode and pending pull requests',
    '- `list_config_history` — Recent commits to the Teamspace configuration folder',
    '',
    '### Available MCP Resources',
    '- `team://docs/AGENTS.md` — This guide',
    '- `team://docs/DESIGN.md` — Team UI design system & token specification',
    '- `team://docs/WORKSPACE.md` — Live workspace projects, outputs & CLI quick reference',
    '- `team://notes` · `team://projects` · `team://status` · `team://config` · `team://skills/<name>`',
    '',
    ...(repo?.connected
      ? [
          '### Configuration as code',
          `- Teamspace configuration (apps, shortcuts, team notes, team skills, team catalog) lives in \`${repo.repo}\` on branch \`${repo.branch}\`, folder \`${repo.path}/\` (${repo.folderUrl}).`,
          '- To change it, open a pull request to that folder; Teamspace applies it after merge. Never commit secrets, tokens or member emails there.',
          '- Team notes and pinned outputs are the exception: they are edited in Teamspace and synced to the repo in the background.',
          '- MCP tokens are read-only and cannot write to Teamspace or the repo.',
          ''
        ]
      : []),
    '## 3. Enabled team skills',
    '',
    ...(skillNames.length
      ? enabledSkills.map((s) => `- **${s.name}**: ${s.summary || 'Team skill'} (\`team://skills/${s.name}\`)`)
      : ['- _No team skills currently enabled._']),
    '',
    '## 4. IBM Cloud Environment & Guardrails',
    '',
    `- **Region:** \`${config?.region || 'us-south'}\``,
    config?.accountId ? `- **Account ID:** \`${config.accountId}\`` : '',
    config?.resourceGroupId ? `- **Resource Group ID:** \`${config.resourceGroupId}\`` : '',
    config?.teamCatalogId ? `- **Team Private Catalog ID:** \`${config.teamCatalogId}\`` : '',
    config?.usersAccessGroupId ? `- **Users Access Group ID:** \`${config.usersAccessGroupId}\`` : '',
    config?.adminsAccessGroupId ? `- **Admins Access Group ID:** \`${config.adminsAccessGroupId}\`` : '',
    `- **CBR Enforcement:** \`${config?.cbrEnforcementMode || 'disabled'}\``,
    '- **Zero Static API Keys:** Teamspace authenticates via a least-privilege Code Engine Trusted Profile (`cr-token` exchange). Never commit API keys, App ID secrets, session secrets, or MCP tokens.',
    '- **Direct UIs Only:** App tiles and links must point to verified `https://` service/SaaS UIs, never `javascript:`/`data:` URLs.',
    ...(context
      ? [
          '',
          '## 5. Workspace context',
          '',
          buildTeamContextMd({ ...context, sections: ['apps', 'shortcuts', 'projects', 'resources', 'attention', 'ibmstatus', 'catalog', 'repo', 'workspace', 'fleet', 'activity'] })
        ]
      : [])
  ]
    .filter((line) => line !== '')
    .join('\n');
}

export function buildDesignMd({ consoleConfig }) {
  const title = consoleConfig?.title || 'Teamspace';
  const tokens = consoleConfig?.tokens || {};
  const light = tokens.light || {};
  const dark = tokens.dark || {};
  const shared = tokens.shared || {};
  const fonts = normalizeFonts(consoleConfig?.fonts);

  const tokenRows = Object.keys(light).map((k) => `| \`${k}\` | \`${light[k]}\` | \`${dark[k] || light[k]}\` |`);

  return [
    `# ${title} — DESIGN.md`,
    '',
    '> Auto-generated from the colors saved in Teamspace **Customize**.',
    '',
    '## Visual System: Rounded Friendly Carbon',
    '',
    '- **Mode Behavior:** Automatically follows the OS preference via `@media (prefers-color-scheme: dark)`. Do **not** render a manual light/dark theme toggle.',
    `- **Theme:** ${THEMES[consoleConfig?.theme]?.name || THEMES[DEFAULT_THEME].name}`,
    `- **Text Font:** \`${FONTS[fonts.text].name}\``,
    `- **Headings Font:** \`${FONTS[fonts.headings].name}\``,
    `- **Code Font:** \`${FONTS[fonts.code].name}\``,
    `- **Card Radius:** \`${shared['--tc-radius-card'] || '20px'}\``,
    `- **Tile Radius:** \`${shared['--tc-radius-tile'] || '16px'}\``,
    `- **Pill Radius:** \`${shared['--tc-radius-pill'] || '999px'}\``,
    '',
    '## Color & Surface Tokens',
    '',
    '| CSS Variable | Light Value | Dark Value |',
    '| --- | --- | --- |',
    ...tokenRows,
    '',
    '## Layout & Responsiveness Rules',
    '',
    '- **Viewports:** Support phone (`360px`), tablet (`768px`), and desktop (`1200px+`) cleanly with `<meta name="viewport" content="width=device-width, initial-scale=1">` and zero horizontal page overflow.',
    '- **Touch Targets:** Keep interactive pills, buttons, and controls comfortable (`>= 44px` on horizontal strips/mobile actions).',
    '- **Horizontal Strips:** Project cards (in compact mode) and Shortcut pills scroll smoothly inside their own horizontal overflow container.',
    '- **Outbound Safety:** Route every external link through `target="_blank" rel="noopener noreferrer"` and validate `https://`-only URLs.',
    '',
    ...COMPONENTS_MD
  ].join('\n');
}

/**
 * The Components section of DESIGN.md: Teamspace's own UI is built from public/components.js, one function per
 * pattern (options object in, DOM node out, text via textContent). Build the same patterns the same way.
 */
export const COMPONENTS_MD = [
  '## Components',
  '',
  'Accessibility: WCAG 2.2 AA plus 44×44 px targets, a 3px focus ring, 7:1 body text and reduced motion (docs/accessibility.md). The components carry the names, roles, states and keyboard behaviour; build with them and pages inherit it.',
  '',
  'Teamspace builds every repeated control from one function in `public/components.js`, so a pattern looks and behaves the same everywhere. Each takes an options object and returns DOM nodes; text is set with `textContent`, never parsed HTML. Tests (`test/components.test.js`) fail if a copy is hand-rolled elsewhere.',
  '',
  '| Component | Use it for | Usage |',
  '| --- | --- | --- |',
  "| `el` | Any element | `el('p', { class: 'tc-muted-sm', text })` |",
  '| `disclosure` | An expandable bar: the whole bar is one 44px button with `aria-expanded` | `disclosure({ head, body, open, onToggle })` |',
  '| `collapsibleSection` | Every titled settings section (all of Customize); starts collapsed | `collapsibleSection({ title, subtitle, children, open })` |',
  '| `toggleButton` | A button that shows or hides something else (Edit settings, Show full prompt, Rollback…) | `toggleButton({ labels: [closed, open], controls, onToggle })` |',
  "| `tabs` | Tab rows (`tabs`), pill sub-tabs (`subtabs`) and the segmented content switcher (`switcher`): `role=tab`, `aria-selected`, roving tabindex, Arrow/Home/End; one tab or none renders no row | `tabs({ items, value, variant, panel, onChange })` → `{ element, select, setLabel }` |",
  '| `confirmButton` | Destructive actions: first click arms (announced), second confirms; no time limit, disarms on Esc or blur; keeps its longer label\'s width | `confirmButton({ text, confirmText, onConfirm })` |',
  '| `stableWidth` | Any text button whose label changes (Show more / Show less): always as wide as its longest label, so nothing moves | `stableWidth(button, [labelA, labelB])` |',
  '| `combobox` | A field with suggestions (ARIA combobox + listbox): arrows, Enter, Escape, disabled options, a polite count | `combobox({ input, getOptions, onSelect })` |',
  '| `backHeader` | A sub-view inside a panel: "← Back" and a title; Escape goes back too | `backHeader({ title, onBack, scope })` |',
  '| `scrollArea` | A capped Home card body: a scroller only while it overflows, never traps page scrolling | `scrollArea(node)` |',
  '| `sortable` | Drag to reorder: the item is its own ghost slot, a few px of hysteresis, Escape restores, "Moved · Undo"; keyboard keeps Move up / down | `sortable(node, { id, type, onReorder, label })` |',
  '| `scrollFade` | Faint edge fades on any scroller, only toward hidden content (none at the start); mask-image, so clicks pass through | `scrollFade(node, { axis: \'x\' \| \'y\' })` |',
  '| `filterChips` | Single-select chip row (`role=radiogroup`) that scrolls sideways | `filterChips({ options, value, onChange })` |',
  '| `emptyState` | An empty widget: one short sentence on how content appears, at most one action; copy lives in `public/emptyStates.js`, worded per role | `emptyState({ title, text, action, compact })` |',
  '| `errorState` | A widget that could not load, with Retry | `errorState({ title, text, onRetry })` |',
  '| `skeletonLines` | Loading placeholders (hidden from screen readers) | `skeletonLines([90, 70])` |',
  '| `lockBadge` | "Locked by Platform Team" beside a control fleet_policy sets | `lockBadge(locked)` |',
  '| `switchField` | A switch with its label, optional badge and a one-line explanation (`aria-describedby`) | `switchField({ label, help, checked, onChange })` |',
  '| `actionRow` | Save/Cancel on the left, a destructive action on the right (own line on phones) | `actionRow({ start, end })` |',
  '| `notice` | Inline callouts inside a panel (`info` or `warning`) | `notice({ tone, title, text, children })` |',
  '| `keyRow` | One key or token: label, tags, meta, status dot, actions | `keyRow({ label, tags, meta, status, actions })` |',
  '| `toast` | Short message at the bottom of the page (polite live region); with an action (Retry, Undo) it stays until used or dismissed | `toast(host, message, { action })` |',
  '| `band` | A tinted strip inside a card, settings section or drawer (estimates, previews, a note with an action): full width, no inner border or radius, never a grey box nested in a box | `band(children, { className, label })` |',
  '| `linkPreview` | The tile after an Admin pastes a link for a custom app or shortcut: stored icon (or the Carbon fallback), name, hostname, a note when the page could not be read | `linkPreview({ name, hostname, iconUrl, fallback, note, loading, onClearIcon })` |',
  '| `createDrawer` | The one right-hand panel shell: one open at a time, opens at the top, traps focus, returns focus on close | `createDrawer({ drawer, backdrop, body, title, subtitle, closeBtn })` → `{ open, close }` |'
];

export function buildWorkspaceMd({ baseUrl, config, projects = [], catalog = {}, statusPulse = {}, context = null }) {
  const origin = cleanOrigin(baseUrl);
  const region = config?.region || 'us-south';
  const blocks = statusPulse?.blocks || [];
  const privateOfferings = catalog?.privateOfferings || [];
  const curatedOfferings = catalog?.curatedOfferings || [];

  const projectSections = projects.length
    ? projects.flatMap((p) => {
        const outs = (p.outputs || []).slice(0, 8).map((o) => `  - \`${o.key}\`: \`${o.value}\``);
        return [
          `- **${p.name}** (${p.region}, status: **${p.statusLabel}**, ${p.configCount} configs)`,
          ...(outs.length ? outs : ['  - _No outputs exported yet._'])
        ];
      })
    : ['- _No IBM Cloud Projects deployed yet._'];

  if (context) {
    return [
      `# ${context.consoleConfig?.title || config?.teamName || 'Teamspace'} — WORKSPACE.md`,
      '',
      `Live workspace snapshot from \`${origin}\`.`,
      '',
      buildTeamContextMd(context),
      '',
      '## More detail over MCP (read-only)',
      '- `get_project_resources` (project_id): configurations, last deploy, attention items and deployed resources (type, name, CRN, region, status).',
      '- `get_project_architecture` (project_id): the live architecture graph (function lanes, dependency edges, drift and incident flags), Mermaid, a text alternative and the team diagram style. No attribute values.',
      '- `get_recent_activity` (limit, since): recent team changes, newest first.',
      '- `get_ibm_cloud_status`: IBM Cloud incidents, degradations and maintenance, team-affecting first.',
      '',
      '## IBM Cloud CLI Quick Reference',
      '```bash',
      `ibmcloud login --sso -r ${region}${config?.resourceGroupId ? ` -g ${config.resourceGroupId}` : ''}`,
      `ibmcloud target -r ${region}`,
      'ibmcloud project list',
      '```'
    ].join('\n');
  }

  return [
    `# ${config?.teamName || 'Teamspace'} — WORKSPACE.md`,
    '',
    `Live workspace snapshot from \`${origin}\`.`,
    '',
    '## Status pulse',
    ...(blocks.length ? blocks.map((b) => `- **[${String(b.tone || 'neutral').toUpperCase()}] ${b.badge}:** ${b.text}`) : ['- All systems operational']),
    '',
    '## Active IBM Cloud Projects & Outputs',
    ...projectSections,
    '',
    '## Team catalog',
    `- **Private Offerings:** ${privateOfferings.length ? privateOfferings.map((o) => o.label).join(', ') : 'None yet'}`,
    `- **Curated IBM Cloud DAs:** ${curatedOfferings.length ? curatedOfferings.map((o) => o.label).join(', ') : 'None'}`,
    '',
    '## IBM Cloud CLI Quick Reference',
    '```bash',
    `ibmcloud login --sso -r ${region}${config?.resourceGroupId ? ` -g ${config.resourceGroupId}` : ''}`,
    `ibmcloud target -r ${region}`,
    'ibmcloud project list',
    'ibmcloud iam access-groups',
    '```'
  ].join('\n');
}

/** The environment variable every prompt and the Agent Kit reference instead of the key itself. */
export const MCP_TOKEN_ENV = 'TEAMSPACE_MCP_TOKEN';
export const MCP_TOKEN_REF = '${TEAMSPACE_MCP_TOKEN}';

/** Short per-client notes for keeping the key in TEAMSPACE_MCP_TOKEN (AGENTS.md and Connect your agent). */
export const MCP_TOKEN_CLIENT_NOTES = [
  ['Shell', 'export TEAMSPACE_MCP_TOKEN=tc_mcp_… in your shell profile (or a git-ignored .env), then restart the agent.'],
  ['Claude Code', '.mcp.json expands "Authorization": "Bearer ${TEAMSPACE_MCP_TOKEN}" when it starts.'],
  ['Cursor', '.cursor/mcp.json: "Authorization": "Bearer ${env:TEAMSPACE_MCP_TOKEN}".'],
  ['IBM Bob', '.bob/mcp.json: "Authorization": "Bearer ${env:TEAMSPACE_MCP_TOKEN}".']
];

/**
 * The prompt that connects a coding agent. It never holds a key: the Agent Kit download and the MCP header refer to
 * ${TEAMSPACE_MCP_TOKEN}, which the person sets from the key shown once in Connect your agent.
 */
export function buildAgentSetupPrompt({ baseUrl, config, consoleConfig, enabledSkills = [] }) {
  const origin = cleanOrigin(baseUrl);
  const title = consoleConfig?.title || config?.teamName || 'Teamspace';
  const authHeader = config?.demoMode ? 'Bearer demo-local-token' : `Bearer ${MCP_TOKEN_REF}`;
  const skillCount = enabledSkills.length;
  return [
    `Set up this project to use my "${title}" Teamspace (read-only).`,
    ...(config?.demoMode
      ? []
      : [
          `My Teamspace MCP key is in the ${MCP_TOKEN_ENV} environment variable. Never print it, write its value into a file or commit it; always refer to it as ${MCP_TOKEN_REF}. If it isn't set, stop and ask me to set it.`
        ]),
    `1. Download the Agent Kit: curl -sSL -H "Authorization: ${authHeader}" "${origin}/api/agent-kit.zip" -o /tmp/teamspace-kit.zip`,
    `   It holds AGENTS.md, DESIGN.md, WORKSPACE.md, mcp.json and the ${skillCount} enabled team skills under skills/.`,
    '2. Unpack it here. Put the skills where your tooling expects them: .bob/skills/ for IBM Bob, .claude/skills/ for Claude Code; otherwise keep skills/ and reference them from AGENTS.md.',
    `3. Add the MCP server "teamspace" from mcp.json: ${origin}/mcp, type streamable-http, header "Authorization: ${authHeader}".`,
    ...(config?.demoMode
      ? []
      : [`   Keep the variable reference, never the key: Claude Code expands ${MCP_TOKEN_REF} in .mcp.json; Cursor and IBM Bob use \${env:${MCP_TOKEN_ENV}}.`]),
    '4. Read AGENTS.md first, then follow the team skills.',
    '5. Check the connection with the get_team_notes and list_projects_and_exports tools.',
    `6. Optional: refresh the skills later from ${origin}/api/skills/bundle.zip (same header).`
  ].join('\n');
}

/**
 * The prompt for a coding agent that signs in with MCP OAuth: just the URL. The client discovers the sign-in from
 * /mcp's 401, opens the browser for Teamspace sign-in and consent, and keeps the tokens itself.
 */
export function buildAgentOauthPrompt({ baseUrl, config, consoleConfig, enabledSkills = [] }) {
  const origin = cleanOrigin(baseUrl);
  const title = consoleConfig?.title || config?.teamName || 'Teamspace';
  return [
    `Set up this project to use my "${title}" Teamspace.`,
    `1. Add the MCP server "teamspace": ${origin}/mcp (streamable HTTP) with no key or Authorization header. It signs in with OAuth: your client opens my browser, I sign in to Teamspace and approve.`,
    `   Claude Code: claude mcp add --transport http teamspace ${origin}/mcp, then run /mcp and choose Authenticate. Other clients: add {"teamspace": {"type": "http", "url": "${origin}/mcp"}} to the MCP config.`,
    `2. Once connected, read the team://docs/AGENTS.md resource first. Then save the ${enabledSkills.length} enabled team skills (list_team_skills, get_team_skill) where your tooling expects them: .bob/skills/<name>/SKILL.md for IBM Bob, .claude/skills/<name>/SKILL.md for Claude Code.`,
    '3. Check the connection with the get_team_notes and list_projects_and_exports tools.',
    'Never write tokens into files: your MCP client keeps the sign-in.'
  ].join('\n');
}
