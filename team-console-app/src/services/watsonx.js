import { httpError, logError } from '../errors.js';
import { createMutex } from '../mutex.js';

export const SUPPORTED_MODELS = [
  { id: 'ibm/granite-4-h-small', label: 'Granite 4.0 H Small (Recommended)' },
  { id: 'meta-llama/llama-3-3-70b-instruct', label: 'Llama 3.3 70B Instruct (every region)' },
  { id: 'mistralai/mistral-small-3-1-24b-instruct-2503', label: 'Mistral Small 3.1 24B' }
];

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3);
}

export function createWatsonxService(config, { iamClient, store, fetchImpl = globalThis.fetch } = {}) {
  const budgetLock = createMutex();
  const replacedModels = new Map();

  async function buildWorkspaceContext({ projects, catalog, consoleConfig, skills, notes, statusPulse }) {
    const projectLines = (projects || []).map((p) => {
      const outs = (p.outputs || []).slice(0, 6).map((o) => `${o.key}=${o.value}`).join(', ');
      return `- ${p.name} (${p.region}, ${p.statusLabel}, ${p.configCount} configs): ${outs}`;
    });
    const skillLines = (skills || []).map((s) => `- ${s.name}: ${s.summary}`);
    const statusLines = (statusPulse?.blocks || []).map((b) => `- [${b.tone.toUpperCase()}] ${b.badge} — ${b.text}`);

    return [
      `You are the Team Console AI Assistant for "${consoleConfig?.title || config.teamName}".`,
      'Answer concisely, accurately, and practically using the live workspace state below.',
      'Include exact project output values, console URLs, or MCP instructions when relevant.',
      '',
      '## Urgent Status Pulse',
      ...(statusLines.length ? statusLines : ['- All healthy']),
      '',
      '## Active IBM Cloud Projects & Outputs',
      ...(projectLines.length ? projectLines : ['- No projects deployed yet']),
      '',
      '## Shared Team Notes',
      notes?.title ? `Title: ${notes.title}` : '',
      notes?.markdown || '(empty)',
      '',
      '## Team Catalog',
      `Private offerings: ${(catalog?.privateOfferings || []).length}; Curated IBM DAs: ${(catalog?.curatedOfferings || []).map((o) => o.label).join(', ')}`,
      '',
      '## Team Skills',
      ...(skillLines.length ? skillLines : ['- None'])
    ].join('\n');
  }

  function mockChatReply(prompt, contextData) {
    const q = prompt.toLowerCase();
    const projects = contextData.projects || [];
    const notes = contextData.notes || {};
    const statusBlocks = contextData.statusPulse?.blocks || [];

    if (q.includes('mcp') || q.includes('bob') || q.includes('claude') || q.includes('cursor')) {
      return {
        reply: [
          'Your shared **Team Console MCP Server** is ready at `/mcp` (Streamable HTTP) with 8 tools including `list_projects_and_exports`, `get_project_outputs`, `get_team_notes`, `get_urgent_status`, and `get_team_skill`.',
          '',
          '1. Click **Connect AI** in the top header to copy the JSON config for IBM Bob, Claude Code/Desktop, or Cursor.',
          '2. Download the `.bob/skills/` bundle zip (4 starter skills: `team-da-architect`, `project-export-lookup`, `pr-and-release-check`, and `onboard-teammate`).'
        ].join('\n'),
        actions: [
          { type: 'copy-mcp', label: 'Copy MCP Config' },
          { type: 'open-connect-ai', label: 'Open Connect AI' }
        ],
        modelUsed: 'demo-mock'
      };
    }

    if (q.includes('recommend') || q.includes('da') || q.includes('catalog') || q.includes('template')) {
      return {
        reply: [
          'Your private **Team Catalog** is currently empty — open **+ New project → Team Catalog** to publish team offerings, or start from **Try Ours (IBM Cloud)**:',
          '- **Enterprise Vibes Clubhouse** (`$0 Lite`) — AI studio + hosted site on Code Engine & COS Lite',
          '- **watsonx.ai Studio & Runtime** (`$0 Lite`) — Granite inference workspace',
          '- **VPC Landing Zone (Quickstart)** — multi-zone VPC & subnet foundation'
        ].join('\n'),
        actions: [
          { type: 'open-new-project', label: 'Open + New project' },
          { type: 'external', label: 'Open Team Catalog', url: contextData.catalog?.teamCatalogUrl || 'https://cloud.ibm.com/admin/catalogs/private' }
        ],
        modelUsed: 'demo-mock'
      };
    }

    const failed = projects.filter((p) => p.statusTone === 'red' || p.statusTone === 'yellow');
    const summaryLines = projects.map((p) => {
      const topOuts = (p.outputs || []).slice(0, 2).map((o) => `\`${o.key}: ${o.value}\``).join(', ');
      return `- **${p.name}** (${p.region}, **${p.statusLabel}**): ${topOuts || 'no outputs'}`;
    });
    const firstUrl = projects[0]?.outputs?.find((o) => o.key.includes('url'))?.value || 'radio.us-south.codeengine.app';

    return {
      reply: [
        `Here is your workspace summary across **${projects.length} projects** (${failed.length} needing attention):`,
        '',
        ...summaryLines,
        '',
        statusBlocks.length ? `**Status Pulse:** ${statusBlocks.map((b) => `${b.badge} (${b.text})`).join(' · ')}` : '',
        notes?.title ? `**Team Notes (${notes.title}):** last updated by ${notes.updatedBy}.` : ''
      ].filter(Boolean).join('\n'),
      actions: [
        { type: 'copy', label: 'Copy URL', value: firstUrl.startsWith('http') ? firstUrl : `https://${firstUrl}` },
        { type: 'external', label: 'Open in Console', url: projects[0]?.consoleUrl || 'https://cloud.ibm.com/projects' },
        { type: 'copy-mcp', label: 'Copy MCP Config' }
      ],
      modelUsed: 'demo-mock'
    };
  }

  async function findAvailableModel(missing) {
    try {
      const res = await fetchImpl(
        `${config.watsonxUrl}/ml/v1/foundation_model_specs?version=2025-02-11&filters=function_text_chat&limit=200`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) return null;
      const data = await res.json();
      const offered = new Set((data?.resources || []).map((r) => r?.model_id).filter(Boolean));
      const pick = SUPPORTED_MODELS.find((m) => m.id !== missing && offered.has(m.id));
      return pick ? pick.id : null;
    } catch {
      return null;
    }
  }

  async function chat({ prompt, history = [], contextData }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) throw httpError(400, 'Prompt is required.');
    if (cleanPrompt.length > 4000) throw httpError(400, 'Prompt is too long (max 4,000 characters).');
    if (!config.watsonxEnabled) throw httpError(400, 'watsonx.ai assistant is disabled.');

    if (config.watsonxMock || !iamClient?.isConfigured() || !config.watsonxProjectId) {
      const mocked = mockChatReply(cleanPrompt, contextData);
      const usage = await store.addTokenUsage(estimateTokens(cleanPrompt), estimateTokens(mocked.reply));
      return { ...mocked, usage };
    }

    await budgetLock.run(async () => {
      const usage = await store.getTokenUsage();
      if (usage.totalTokens >= config.watsonxMonthlyTokenLimit) {
        throw httpError(429, `Monthly free watsonx.ai Lite limit (${config.watsonxMonthlyTokenLimit} tokens) reached.`);
      }
    });

    const systemPrompt = await buildWorkspaceContext(contextData);
    const messages = [
      { role: 'system', content: systemPrompt },
      ...(Array.isArray(history) ? history.slice(-8) : [])
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) })),
      { role: 'user', content: cleanPrompt }
    ];

    const token = await iamClient.getAccessToken();
    const endpoint = `${config.watsonxUrl}/ml/v1/text/chat?version=2025-02-11`;
    const post = (modelId) =>
      fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          model_id: modelId,
          project_id: config.watsonxProjectId,
          messages,
          parameters: { max_tokens: 1200, temperature: 0.2 }
        })
      });

    let modelUsed = replacedModels.get(config.watsonxModelId) || config.watsonxModelId;
    let res = await post(modelUsed);
    if (res.status === 404) {
      const alt = await findAvailableModel(modelUsed);
      if (alt) {
        replacedModels.set(config.watsonxModelId, alt);
        modelUsed = alt;
        res = await post(modelUsed);
      }
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      logError(`watsonx.ai chat failed (${res.status})`, new Error(detail.slice(0, 200)));
      throw httpError(502, `watsonx.ai request failed (${res.status}).`, { expose: true });
    }

    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content || data?.results?.[0]?.generated_text || 'No response generated.';
    const inputTokens = data?.usage?.prompt_tokens ?? messages.reduce((n, m) => n + estimateTokens(m.content), 16);
    const outputTokens = data?.usage?.completion_tokens ?? estimateTokens(reply);
    const usage = await store.addTokenUsage(inputTokens, outputTokens);

    return {
      reply,
      modelUsed,
      usage,
      actions: [
        { type: 'copy-mcp', label: 'Copy MCP Config' },
        { type: 'external', label: 'Open IBM Cloud Projects', url: 'https://cloud.ibm.com/projects' }
      ]
    };
  }

  return { chat };
}
