function cleanOrigin(baseUrl) {
  return String(baseUrl || '').replace(/\/+$/, '');
}

export function buildAgentsMd({ baseUrl, config, consoleConfig, notes, enabledSkills = [], repo = null }) {
  const origin = cleanOrigin(baseUrl);
  const title = consoleConfig?.title || config?.teamName || 'Team Console';
  const assistantName = consoleConfig?.assistantName || 'Team Console';
  const skillNames = enabledSkills.map((s) => s.name);

  return [
    `# ${title} — AGENTS.md`,
    '',
    `> Workspace AI Assistant: **${assistantName}** · Region: \`${config?.region || 'us-south'}\``,
    '',
    '## 1. Shared Team Notes (Read & Heed First)',
    '',
    notes?.title ? `### ${notes.title}` : '',
    notes?.markdown || '_No team notes yet._',
    notes?.updatedBy ? `_Last edited by ${notes.updatedBy}_` : '',
    '',
    '## 2. Connect via MCP',
    '',
    `- **Endpoint:** \`${origin}/mcp\` (transport: \`streamable-http\`, JSON-RPC 2.0 \`POST\`)`,
    `- **Auth:** ${config?.demoMode ? 'Open locally in `DEMO_MODE=true`; in production pass `Authorization: Bearer <YOUR_SCOPED_MCP_TOKEN>`' : '`Authorization: Bearer <YOUR_SCOPED_MCP_TOKEN>` (minted by an Admin in Console Settings → MCP Tokens)'}`,
    `- **Agent Kit bundle:** \`GET ${origin}/api/agent-kit.zip\``,
    `- **Discovery:** \`${origin}/.well-known/llms.txt\``,
    '',
    '### Available MCP Tools (Read-Only Scoped)',
    '- `list_projects_and_exports` — Active IBM Cloud Projects, statuses, and exported outputs',
    '- `get_project_outputs` — Detailed outputs and pinned keys for a single project',
    '- `list_team_catalog` — Team Private Catalog & curated IBM Cloud Deployable Architectures',
    '- `list_team_apps_and_shortcuts` — Team app launcher links and shortcuts',
    '- `list_team_skills` — Enabled Team Skills (`SKILL.md` summaries)',
    '- `get_team_skill` — Full Markdown instructions for a skill',
    '- `get_team_notes` — Live Shared Team Notes',
    '- `get_urgent_status` — Urgent Status Pulse across projects',
    '- `get_team_repo` — The GitHub repo holding this Teamspace configuration as code, its sync mode and pending pull requests',
    '- `list_config_history` — Recent commits to the Teamspace configuration folder',
    '',
    '### Available MCP Resources',
    '- `team://docs/AGENTS.md` — This guide',
    '- `team://docs/DESIGN.md` — Team UI design system & token specification',
    '- `team://docs/WORKSPACE.md` — Live workspace projects, outputs & CLI quick reference',
    '- `team://notes` · `team://projects` · `team://config` · `team://skills/<name>`',
    '',
    ...(repo?.connected
      ? [
          '### Configuration as code',
          `- Teamspace configuration (apps, shortcuts, Team Notes, Team Skills, Team Catalog) lives in \`${repo.repo}\` on branch \`${repo.branch}\`, folder \`${repo.path}/\` (${repo.folderUrl}).`,
          '- To change it, open a pull request to that folder; Teamspace applies it after merge. Never commit secrets, tokens or member emails there.',
          '- Team Notes and pinned outputs are the exception: they are edited in Teamspace and synced to the repo in the background.',
          '- MCP tokens are read-only and cannot write to Teamspace or the repo.',
          ''
        ]
      : []),
    '## 3. Enabled Team Skills',
    '',
    ...(skillNames.length
      ? enabledSkills.map((s) => `- **${s.name}**: ${s.summary || 'Team skill'} (\`team://skills/${s.name}\`)`)
      : ['- _No Team Skills currently enabled._']),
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
    '- **Zero Static API Keys:** Team Console authenticates via a least-privilege Code Engine Trusted Profile (`cr-token` exchange). Never commit API keys, App ID secrets, session secrets, or MCP tokens.',
    '- **Direct UIs Only:** App tiles and links must point to verified `https://` service/SaaS UIs, never `javascript:`/`data:` URLs.'
  ]
    .filter((line) => line !== '')
    .join('\n');
}

export function buildDesignMd({ consoleConfig }) {
  const title = consoleConfig?.title || 'Team Console';
  const tokens = consoleConfig?.tokens || {};
  const light = tokens.light || {};
  const dark = tokens.dark || {};
  const shared = tokens.shared || {};

  const tokenRows = Object.keys(light).map((k) => `| \`${k}\` | \`${light[k]}\` | \`${dark[k] || light[k]}\` |`);

  return [
    `# ${title} — DESIGN.md`,
    '',
    '> Auto-generated from the saved **Brand & Design Tokens** in Team Console Settings.',
    '',
    '## Visual System: Rounded Friendly Carbon',
    '',
    '- **Mode Behavior:** Automatically follows the OS preference via `@media (prefers-color-scheme: dark)`. Do **not** render a manual light/dark theme toggle.',
    `- **Sans Font:** \`${shared['--tc-font-sans'] || "'IBM Plex Sans', sans-serif"}\``,
    `- **Mono Font:** \`${shared['--tc-font-mono'] || "'IBM Plex Mono', monospace"}\``,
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
    '- **Outbound Safety:** Route every external link through `target="_blank" rel="noopener noreferrer"` and validate `https://`-only URLs.'
  ].join('\n');
}

export function buildWorkspaceMd({ baseUrl, config, projects = [], catalog = {}, statusPulse = {} }) {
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

  return [
    `# ${config?.teamName || 'Team Console'} — WORKSPACE.md`,
    '',
    `Live workspace snapshot from \`${origin}\`.`,
    '',
    '## Status Pulse',
    ...(blocks.length ? blocks.map((b) => `- **[${String(b.tone || 'neutral').toUpperCase()}] ${b.badge}:** ${b.text}`) : ['- All systems operational']),
    '',
    '## Active IBM Cloud Projects & Outputs',
    ...projectSections,
    '',
    '## Team Catalog',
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

export function buildAgentSetupPrompt({ baseUrl, config, consoleConfig, enabledSkills = [], token = '' }) {
  const origin = cleanOrigin(baseUrl);
  const title = consoleConfig?.title || config?.teamName || 'Team Console';
  const authHeader = token
    ? `Bearer ${token}`
    : config?.demoMode
      ? 'Bearer demo-local-token'
      : 'Bearer <YOUR_SCOPED_MCP_TOKEN>';
  const skillNames = enabledSkills.map((s) => s.name);

  return [
    `Connect to my "${title}" workspace on IBM Cloud so you have full context on our team's projects, exported outputs, Shared Team Notes, UI design tokens, and Team Skills.`,
    '',
    '1. Register this shared MCP server in your MCP config (`.bob/mcp.json`, Claude Code, or Cursor):',
    '```json',
    JSON.stringify(
      {
        mcpServers: {
          'team-console': {
            type: 'streamable-http',
            url: `${origin}/mcp`,
            headers: {
              Authorization: authHeader
            }
          }
        }
      },
      null,
      2
    ),
    '```',
    '',
    `2. Download and unpack the Agent Kit bundle into this workspace (contains AGENTS.md, DESIGN.md, WORKSPACE.md, mcp.json, and ${skillNames.length} enabled skills: ${skillNames.join(', ') || 'none'}):`,
    '```bash',
    `curl -sSL -H "Authorization: ${authHeader}" "${origin}/api/agent-kit.zip" -o /tmp/team-console-kit.zip && unzip -o /tmp/team-console-kit.zip -d .team-console`,
    '```',
    `Or read the live Markdown docs directly: ${origin}/AGENTS.md · ${origin}/DESIGN.md · ${origin}/WORKSPACE.md`,
    '',
    '3. Verify the connection by calling `get_team_notes` and `list_projects_and_exports`, and read & heed `AGENTS.md` + `DESIGN.md` before making changes.'
  ].join('\n');
}
