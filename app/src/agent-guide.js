export function buildMcpClientConfig(baseUrl, tokenPlaceholder = '<YOUR_AGENT_TOKEN>') {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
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
  const origin = String(baseUrl || '').replace(/\/+$/, '');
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
- **Hosted Static Site:** ${origin}/site/
- **Streamable HTTP MCP Endpoint:** ${origin}/api/mcp
- **Storage Backend:** ${(posture?.storage?.mode || config.storageMode || 'local').toUpperCase()} (${cosBucket})
- **Management Plane (IBM Cloud Projects):** ${projectUrl}

## Quick Setup in \`.bob/mcp.json\`
Place a \`ev_agent_...\` token minted inside **Studio → Agent Connect** into \`.bob/mcp.json\` (or \`~/.bob/settings/mcp.json\`):

\`\`\`json
${JSON.stringify(buildMcpClientConfig(origin), null, 2)}
\`\`\`

## MCP Tools Available
- \`list_files\` / \`read_file\` — inspect live HTML, CSS, JS, and static assets.
- \`write_file\` / \`upload_bundle\` / \`delete_file\` — publish updates directly to \`${origin}/site/\` with automatic snapshot versioning.
- \`list_versions\` / \`restore_version\` — roll back across up to 15 snapshots.
- \`get_posture\` — inspect IAM Trusted Profile, CBR mode, storage, and watsonx.ai quota.

## Static & Security Guardrails
- Keep \`index.html\` as the root entry point; assets must be strictly static/client-side (max 20 MB JSON payload, 200 ZIP files).
- Never commit or echo \`ev_agent_...\` tokens inside hosted site files or git commits.
- Apply infrastructure/config changes through IBM Cloud Projects (${projectUrl}), not manual console edits.
`;
}

export function buildLlmsTxt(config, baseUrl) {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  return `# Enterprise Vibes Clubhouse

> Deployed single-user vibe coding studio and static web host on IBM Cloud Code Engine, managed by IBM Cloud Projects.

## Live URLs
- Hosted Static Site: ${origin}/site/
- Vibe Coding Studio: ${origin}/studio
- Personalized Agent Guide (auth required): ${origin}/api/agent-guide
- HTTP MCP Endpoint (Bearer Agent Token required): ${origin}/api/mcp

## Hosting Rules
- Strictly static web assets served under /site/ (entry point: index.html).
- Allowed extensions: .html, .htm, .css, .js, .mjs, .json, .svg, .png, .jpg, .jpeg, .webp, .gif, .ico, .txt, .md, .woff, .woff2, .xml.
- Max upload JSON body: 20 MB; max ZIP files: 200; single wrapper directories are stripped automatically.
- Up to 15 rollback snapshots are stored automatically.

## Connecting IBM Bob or Any AI Coding Agent
1. Open ${origin}/studio and sign in as the deploying owner.
2. Click "Agent Connect" in the header to download the personalized AGENTS.md, IBM Bob Skill (.bob/skills/enterprise-vibes-clubhouse/SKILL.md), or .bob/mcp.json config, and optionally mint a revocable Bearer token (off by default).
3. Configure IBM Bob (.bob/mcp.json) or any MCP client with "type": "streamable-http", URL ${origin}/api/mcp, and header "Authorization: Bearer <YOUR_AGENT_TOKEN>".

## MCP Tools Exposed by /api/mcp
- list_files: List workspace files and metadata.
- read_file: Read text content of a workspace file (defaults to index.html).
- write_file: Create or update a workspace file and create a snapshot.
- delete_file: Delete a non-entry file.
- upload_bundle: Upload base64 .html, .zip, or static asset.
- list_versions: List available rollback snapshots (up to 15).
- restore_version: Restore a snapshot by versionId.
- get_posture: Inspect IBM Cloud security posture, storage mode, and watsonx token meter.
- get_agent_guide: Retrieve this deployment's personalized AGENTS.md and MCP config snippet.

## Security & Management Plane Notes
- Agent tokens are disabled by default (0 active tokens), SHA-256 hashed at rest, capped at 5 active tokens, and revocable in one click.
- Bearer agent tokens cannot manage tokens (/api/agent/tokens*) or spend the owner's watsonx.ai free token quota (/api/vibe).
- Infrastructure changes must be applied through IBM Cloud Projects, not console edits.
`;
}

export function buildAgentGuideMarkdown(config, baseUrl, posture = null) {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  const mcpConfig = buildMcpClientConfig(origin);
  const projectUrl =
    posture?.managementPlane?.consoleUrl ||
    (config.projectId ? `https://cloud.ibm.com/projects/${config.projectId}` : 'https://cloud.ibm.com/projects');
  const cosBucket = config.cosBucket || posture?.storage?.cosBucket || 'local-dev-store';
  const storageMode = posture?.storage?.mode || config.storageMode || 'local';
  const cbrMode = config.cbrEnforcementMode || 'report';
  const wxModel = config.watsonxModelId || 'ibm/granite-3-3-8b-instruct';

  return `# AGENTS.md — Enterprise Vibes Clubhouse Live Workspace Guide

This guide was generated dynamically for your deployed **Enterprise Vibes Clubhouse** instance (zero secrets included).

## Live Deployment Coordinates
- **Studio URL:** ${origin}/studio
- **Hosted Site URL:** ${origin}/site/
- **Public Agent Discovery (\`llms.txt\`):** ${origin}/llms.txt
- **HTTP MCP Endpoint:** ${origin}/api/mcp
- **IBM Cloud Region:** ${config.region || 'us-south'}
- **Management Plane:** IBM Cloud Projects (${config.projectEnvironment || 'production'}) — ${projectUrl}
- **Storage Backend:** ${storageMode.toUpperCase()} (${cosBucket})
- **CBR Mode:** ${cbrMode}
- **watsonx.ai Model:** ${wxModel} (${config.watsonxEnabled ? 'enabled' : 'disabled'})

## Static Hosting Rules
1. Maintain \`index.html\` as the live site entry point served at \`${origin}/site/\`.
2. Keep assets purely client-side/static (\`.html\`, \`.css\`, \`.js\`, \`.svg\`, \`.png\`, \`.json\`, fonts, etc.). No server runtime code.
3. Maximum upload payload is 20 MB (max 200 files per ZIP; single top-level wrapper folders are auto-stripped).
4. Every edit creates a version snapshot (up to 15 retained) so changes can always be rolled back cleanly.

## Day-2 Infrastructure Rule
Do **not** manually alter Code Engine env vars, Trusted Profiles, COS buckets, or CBR rules outside IBM Cloud Projects. Always update configuration inputs in IBM Cloud Projects (${projectUrl}) so Schematics validation and drift detection remain clean.

## Direct MCP Configuration (IBM Bob / IDE / CLI)
Generate an opt-in Bearer token inside **Studio → Agent Connect** (or save this directly to \`.bob/mcp.json\` for IBM Bob):

\`\`\`json
${JSON.stringify(mcpConfig, null, 2)}
\`\`\`

## Direct REST API Quick Examples
\`\`\`bash
export EV_TOKEN="<YOUR_AGENT_TOKEN>"

# Inspect live files
curl -sS -H "Authorization: Bearer $EV_TOKEN" "${origin}/api/site"

# Update index.html directly
curl -sS -X PUT -H "Authorization: Bearer $EV_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"path":"index.html","content":"<!doctype html><html><body><h1>Updated by Agent</h1></body></html>","summary":"Agent update"}' \\
  "${origin}/api/site/file"

# Inspect security posture
curl -sS -H "Authorization: Bearer $EV_TOKEN" "${origin}/api/posture"
\`\`\`
`;
}
