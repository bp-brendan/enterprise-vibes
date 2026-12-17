import { DEMO_NO_ANSWER } from '../cards/demo.js';
import { buildTeamContextMd } from '../context.js';
import { httpError, logError } from '../errors.js';
import { upstreamError } from '../upstream.js';
import { createMutex } from '../mutex.js';
import { rawCleanup, structuredReply } from '../skillFallback.js';
import { broadcastTone } from '../broadcast.js';
import { approxTokens } from '../aiEstimates.js';

export const SUPPORTED_MODELS = [
  { id: 'ibm/granite-4-h-small', label: 'Granite 4.0 H Small (Recommended)' },
  { id: 'meta-llama/llama-3-3-70b-instruct', label: 'Llama 3.3 70B Instruct (every region)' },
  { id: 'mistralai/mistral-small-3-1-24b-instruct-2503', label: 'Mistral Small 3.1 24B' }
];

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3);
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'what', 'when', 'where', 'which', 'who', 'how',
  'our', 'your', 'from', 'are', 'was', 'were', 'have', 'has', 'had', 'about', 'into', 'can',
  'should', 'could', 'would', 'will', 'please', 'tell', 'show', 'give', 'team', 'console',
  'there', 'any', 'all', 'does', 'know'
]);

const DIRECTIVE_RE = /\b(always|never|must|do not|don't|remember|important|rule|prefer|avoid|freeze|no deploy|contact|ping|require|heed|only|before|after)\b/i;

function parseNoteDetails(notes) {
  const title = String(notes?.title || '').trim();
  const raw = String(notes?.markdown || '').trim();
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim())
    .filter(Boolean);
  const directives = lines.filter((line) => DIRECTIVE_RE.test(line));
  return { title, raw, lines, directives };
}

function tokenizeQuery(prompt) {
  return String(prompt || '')
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

export const BREVITY_INSTRUCTION =
  'Be brief: answer in 1-3 sentences or a few short bullets. No preamble, and do not restate the question. Give detail only when asked. Point to the relevant app, project or MCP tool (with its link) rather than explaining at length.';
/** How a skill run answers: the skill's own Markdown template, short and grounded (Granite-class models follow short imperatives best). */
export const SKILL_FORMAT_INSTRUCTION = [
  "Answer with the skill's Output template, in Markdown. Fill it from the workspace state; never repeat the skill's instructions.",
  'Start with the one bold headline line. Use at most 3 ### headings. Keep bullets to 12 words or fewer where possible.',
  'Copy project, app, offering and output names, links and values exactly as shown. Never invent resources, IDs or URLs.',
  'When data is missing, write "Not in your workspace." Drop empty sections. No preamble, no closing remarks.'
].join(' ');
export const SKILL_DETAIL_INSTRUCTION = 'The person asked for more detail: keep the same template and add up to 3 more bullets or rows where they help.';
export const DEFAULT_MAX_TOKENS = 400;
const MORE_DETAIL_ACTION = { type: 'more-detail', label: 'More detail' };
export const DETAIL_MAX_TOKENS = 1200;

const TOPIC_RE = {
  projects: /\b(projects?|outputs?|endpoints?|urls?|deploy\w*|regions?|configs?|repos?|ci|builds?|status|fail\w*|error|fix|broken|drift|attention|architect\w*|diagrams?)\b/i,
  catalog: /\b(catalog|offerings?|architect\w*|da|das|deployable|diagrams?|templates?)\b/i,
  skills: /\b(skills?|practices?|guidelines?|standards?|playbooks?|rules?)\b/i,
  shortcuts: /\b(shortcuts?|links?|billing|iam|account|support)\b/i,
  repo: /\b(repo|github|git|sync|pull requests?|prs?|config)\b/i,
  activity: /\b(recent|change\w*|history|activity|audit|rollback|happened|latest)\b/i,
  resources: /\b(resources?|crns?|instances?|deployed|infrastructure|what.?s running)\b/i,
  ibmstatus: /\b(ibm cloud status|incidents?|outages?|degrad\w*|maintenance|notices?|ibm cloud notices?)\b/i,
  fleet: /\b(fleet|polic(?:y|ies)|locked|platform team)\b/i
};

/**
 * The Ask assistant's system prompt: brief by default, and only the context the question needs.
 * Apps (with Included / Available / Excluded), team notes, workspace posture and what needs attention
 * are always there; project, catalog, activity and skill detail when the question touches them.
 */
export async function buildWorkspaceContext(config, contextData = {}, prompt = '', { skill = null } = {}) {
  const { projects = [], catalog, consoleConfig, skills = [], notes, statusPulse, repo, projectCi, prefs, broadcast = null, workspace = null, recentActivity = [], resources = {}, ibmStatus = null, projectsUnavailable = '' } = contextData;
  const consoleTitle = consoleConfig?.title || config.teamName;
  const assistantName = consoleConfig?.assistantName || 'Workplane';
  // A skill run brings in the context its SKILL.md talks about (projects, catalog, repo...), not just what the prompt names.
  const skillBody = skill ? String(skill.content || '').replace(/^---[\s\S]*?\n---/, '') : '';
  const q = `${String(prompt || '')}\n${skillBody}`;
  const asks = (topic) => TOPIC_RE[topic].test(q);
  const base = { consoleConfig: consoleConfig || {}, projects, catalog, statusPulse, skills, notes, repo, projectCi, prefs, broadcast, workspace, recentActivity, resources, ibmStatus, projectsUnavailable };

  const sections = ['apps', 'attention', 'projects', 'workspace'];
  if (asks('catalog')) sections.push('catalog');
  if (asks('shortcuts')) sections.push('shortcuts');
  if (asks('repo')) sections.push('repo');
  if (asks('activity') || asks('projects')) sections.push('activity');
  // Sections a skill's "Uses" list (or the question) names: deployed resources, IBM Cloud status, fleet policy.
  // `asksAbout` is what Ask read in the question itself: a named project, or what projects are built with.
  const detail = asks('projects') || Boolean(contextData.asksAbout);
  if (asks('resources') || contextData.asksAbout === 'services') sections.push('resources');
  if (asks('ibmstatus')) sections.push('ibmstatus');
  if (asks('fleet')) sections.push('fleet');
  const contextMd = buildTeamContextMd({ ...base, sections, projectDetail: detail, outputsPerProject: 6, diagrams: asks('projects') || asks('catalog') });

  // Other skills' bodies only for a plain question about skills; a skill run needs its own body (added by chat), not theirs.
  const wantSkillBodies = !skill && asks('skills');
  const skillLines = skills.map((s) => {
    const body = wantSkillBodies && s.content ? `\n${String(s.content).slice(0, 2500)}` : '';
    return `- **${s.name}**: ${s.summary}${body}`;
  });
  const notesMd = String(notes?.markdown || '').trim();
  const notesHeading = notes?.heading && !/^team notes$/i.test(notes.heading) ? ` — ${notes.heading}` : '';

  return [
    `You are "${assistantName}", the Workplane AI Assistant for the "${consoleTitle}" workspace.`,
    skill ? 'Answer the team skill at the end in its Output template, briefly.' : BREVITY_INSTRUCTION,
    'Use the workspace state below. Heed the Shared team notes as authoritative team guidance. Never recommend Excluded apps.',
    '',
    `## Shared team notes${notesHeading} (Authoritative Team Guidance — Heed Closely)`,
    notes?.title ? `Title: ${notes.title}` : '',
    notesMd ? (notesMd.length > 2000 ? `${notesMd.slice(0, 2000)}… (truncated)` : notesMd) : '(empty)',
    '',
    contextMd,
    '',
    '## Active team skills',
    ...(skillLines.length ? skillLines : ['- None currently enabled'])
  ].filter((line) => line !== '').join('\n');
}

/**
 * The whole system prompt Ask sends to watsonx.ai: the workspace context plus, for a skill run, the skill's own
 * instructions (one step of a step-by-step skill). Allowance estimates price this same text.
 */
export async function buildChatSystemPrompt(config, contextData = {}, prompt = '', { skill = null, detail = false } = {}) {
  return [
    await buildWorkspaceContext(config, contextData, prompt, { skill }),
    ...(skill
      ? [
          '',
          `## Running team skill: ${skill.name}`,
          'The user ran this skill. Use the workspace state above in place of MCP tool calls. Where the skill needs something you cannot see, say what to check and where.',
          ...(skill.step ? [stepInstruction(skill.step)] : [SKILL_FORMAT_INSTRUCTION]),
          ...(detail ? [SKILL_DETAIL_INSTRUCTION] : []),
          String(skill.content || '').slice(0, 6000)
        ]
      : []),
    ...(contextData.cardsPrompt ? ['', contextData.cardsPrompt] : [])
  ].join('\n');
}

/** For one step of a step-by-step skill: answer only that step, briefly, without the whole Output template. */
export function stepInstruction(step) {
  return [
    `This skill runs step by step. Answer ONLY step ${step.index + 1} of ${step.total}: "${step.title}".`,
    `Step instructions: ${step.prompt}`,
    'Start with a bold headline, then at most 5 bullets or numbered actions. Under 90 words. Do not repeat earlier steps or preview later ones; the page shows Next and Back.'
  ].join('\n');
}

/** Demo-mode reply for a skill run: workspace-grounded output in the skills' shared template (headline, sections, Next steps). */
export function mockSkillReply(skill, contextData = {}, prompt = '') {
  const name = String(skill?.name || '').toLowerCase();
  if (skill?.step && skill.step.fallback !== 'event_list') {
    const st = skill.step;
    const lines = String(st.prompt).split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 5).map((l) => `- ${l.trim()}`);
    return { reply: `${structuredReply({ headline: st.title, sections: [{ title: 'Do this', lines }] })}\n\n_Demo output: a deployed Workplane runs this step with watsonx.ai._`, actions: [], modelUsed: 'demo-mock' };
  }
  const projects = Array.isArray(contextData.projects) ? contextData.projects : [];
  const blocks = Array.isArray(contextData.statusPulse?.blocks) ? contextData.statusPulse.blocks : [];
  const notes = contextData.notes || {};
  const broadcast = contextData.broadcast || null;
  const parsedNotes = parseNoteDetails(notes);
  const urgent = blocks.filter((b) => b.tone === 'red' || b.tone === 'yellow');
  const flagged = projects.filter((p) => p.statusTone === 'red' || p.statusTone === 'yellow');
  const projectsUrl = flagged[0]?.consoleUrl || projects[0]?.consoleUrl || 'https://cloud.ibm.com/projects';
  const openProjects = { type: 'external', label: 'Open IBM Cloud Projects', url: projectsUrl };
  const demoNote = '_Demo output: a deployed Workplane runs this skill with watsonx.ai._';
  const reply = (shape, actions = [openProjects]) => ({ reply: `${structuredReply(shape)}\n\n${demoNote}`, actions, modelUsed: 'demo-mock' });
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const broadcastLine = broadcast?.text ? `- **${broadcast.label || 'Broadcast'}:** ${broadcast.text}` : '';

  if (skill?.fallbackMode === 'raw_cleanup' || name === 'format-team-note') {
    const cleaned = rawCleanup(prompt);
    if (cleaned) {
      return {
        reply: cleaned,
        actions: [{ type: 'save-team-note', label: 'Save to team notes', text: cleaned }],
        modelUsed: 'demo-mock'
      };
    }
    return {
      reply: `Paste your rough notes after \`/${skill?.name || 'format-team-note'}\` and I'll format them into a clean team notes entry ready to save.`,
      actions: [],
      modelUsed: 'demo-mock'
    };
  }

  if (skill?.fallbackMode === 'event_list' || name === 'catch-me-up') {
    const evSection = String(skill?.content || '').match(/## Events since your last visit[^\n]*\n([\s\S]*)$/);
    const evLines = evSection ? evSection[1].split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ') && !/Nothing in the Activity log/.test(l)).slice(0, 5) : [];
    return reply({
      headline: evLines.length ? `${plural(evLines.length, 'change')} since your last visit` : 'Nothing new since your last visit',
      sections: [
        { title: 'Needs action', lines: [broadcastLine, ...urgent.map((b) => `- **${b.badge}**: ${b.text}`)] },
        { title: 'What changed', lines: evLines }
      ],
      next: [
        urgent.length ? `Open **${flagged[0]?.name || 'the failing project'}** in IBM Cloud Projects.` : '',
        parsedNotes.directives.length ? `Heed team notes: ${parsedNotes.directives[0]}` : '',
        'Open **Activity** for the full log.'
      ]
    });
  }

  if (/attention|status|urgent|alert/.test(name)) {
    const red = urgent.filter((b) => b.tone === 'red').map((b) => `- **${b.badge}**: ${b.text}`);
    const yellow = urgent.filter((b) => b.tone === 'yellow').map((b) => `- **${b.badge}**: ${b.text}`);
    for (const p of flagged) (p.statusTone === 'red' ? red : yellow).push(`- **${p.name}** (${p.region}): ${p.statusLabel}${p.consoleUrl ? ` · ${p.consoleUrl}` : ''}`);
    // A broadcast goes under its own tone: Red Alert is Red, Warning is Yellow, Info is not triage.
    const tone = broadcastTone(broadcast);
    if (broadcastLine && tone === 'red') red.unshift(broadcastLine);
    if (broadcastLine && tone === 'yellow') yellow.unshift(broadcastLine);
    const count = red.length + yellow.length;
    return reply({
      headline: count ? `${plural(count, 'item')} need${count === 1 ? 's' : ''} attention` : 'All clear',
      sections: [
        { title: 'Red', lines: red },
        { title: 'Yellow', lines: yellow },
        ...(count ? [] : [{ title: 'Checked', lines: [`- status pulse and ${plural(projects.length, 'project')}`] }])
      ],
      next: flagged.slice(0, 2).map((p) => `Open **${p.name}** in IBM Cloud Projects and check the failing config.`)
    });
  }

  if (/export|output|summar|project/.test(name)) {
    if (!projects.length) return reply({ headline: 'No projects in your workspace yet', next: ['Click **+ New project** to deploy one from the team catalog.'] });
    const ordered = [...flagged, ...projects.filter((p) => !flagged.includes(p))].slice(0, 8);
    const keys = (p) => {
      const pinned = new Set(contextData.consoleConfig?.pinnedOutputs?.[p.id] || []);
      const outs = p.outputs || [];
      const pick = outs.filter((o) => pinned.has(o.key));
      return (pick.length ? pick : outs.slice(0, 2)).map((o) => `\`${o.key}\``).join(', ') || 'none yet';
    };
    const table = ['| Project | Region | State | Key outputs |', '| --- | --- | --- | --- |', ...ordered.map((p) => `| ${p.name} | ${p.region} | ${p.statusLabel || p.status || 'unknown'} | ${keys(p)} |`)];
    if (projects.length > ordered.length) table.push(`| …and ${projects.length - ordered.length} more | | | |`);
    const healthy = projects.length - flagged.length;
    return {
      reply: [
        `**${plural(projects.length, 'project')}: ${healthy} healthy, ${flagged.length} need${flagged.length === 1 ? 's' : ''} attention**`,
        '',
        ...table,
        '',
        structuredReply({
          headline: '',
          sections: [{ title: 'Needs attention', lines: flagged.map((p) => `- **${p.name}**: ${p.statusLabel}`) }],
          next: [flagged[0] ? `Open **${flagged[0].name}** in IBM Cloud Projects.` : '', 'Copy an output from its project card; agents call `get_project_outputs`.']
        }).replace(/^\*\*\*\*\n\n/, ''),
        '',
        demoNote
      ].join('\n'),
      actions: [openProjects],
      modelUsed: 'demo-mock'
    };
  }

  return reply(
    {
      headline: projects.length ? `${plural(projects.length, 'project')}, ${flagged.length ? `${flagged.length} needing attention` : 'all healthy'}` : 'Workspace has no projects yet',
      sections: [
        { title: 'Needs attention', lines: urgent.map((b) => `- **${b.badge}**: ${b.text}`) },
        { title: 'Team notes', lines: parsedNotes.lines.length ? [`- ${parsedNotes.lines[0]}`] : [] }
      ],
      next: [projects.length ? '' : 'Click **+ New project** to deploy one from the team catalog.']
    },
    []
  );
}

export function createWatsonxService(config, { iamClient, store, fetchImpl = globalThis.fetch, aiProvider = null, project = null } = {}) {
  const budgetLock = createMutex();
  const replacedModels = new Map();

  function mockChatReply(prompt, contextData) {
    const q = prompt.toLowerCase();
    const tokens = tokenizeQuery(prompt);
    const projects = contextData.projects || [];
    const notes = contextData.notes || {};
    const parsedNotes = parseNoteDetails(notes);
    const statusBlocks = contextData.statusPulse?.blocks || [];
    const consoleTitle = contextData.consoleConfig?.title || config.teamName;

    const scoredLines = parsedNotes.lines
      .map((line) => {
        const lower = line.toLowerCase();
        const hits = tokens.reduce((n, tok) => n + (lower.includes(tok) ? 1 : 0), 0);
        return { line, hits };
      })
      .filter((item) => item.hits > 0)
      .sort((a, b) => b.hits - a.hits);

    const asksAboutNotes =
      /\b(notes?|memo|announcement|guidance|rules?|instructions?|freeze|schedule|meeting|sandbox|release|thursday|paver|reminder)\b/i.test(prompt) ||
      (parsedNotes.title && tokens.some((tok) => parsedNotes.title.toLowerCase().includes(tok)));

    const noteHeedFooter = (() => {
      if (!parsedNotes.lines.length) return '';
      const salient = parsedNotes.directives.length ? parsedNotes.directives : parsedNotes.lines.slice(0, 2);
      const heading = parsedNotes.title ? `**Heeding team notes (${parsedNotes.title}):**` : '**Heeding team notes:**';
      return [heading, ...salient.slice(0, 3).map((l) => `- ${l}`)].join('\n');
    })();

    // One shared word ("projects") isn't a question about the notes.
    if (asksAboutNotes || scoredLines.some((l) => l.hits > 1)) {
      const relevant = scoredLines.length > 0 ? scoredLines.map((s) => s.line) : parsedNotes.lines;
      const directivesBlock = parsedNotes.directives.length
        ? ['', '**Key rules/guidance being heeded:**', ...parsedNotes.directives.map((d) => `- ${d}`)]
        : [];
      return {
        reply: [
          `From **team notes${parsedNotes.title ? ` — ${parsedNotes.title}` : ''}** (updated by ${notes.updatedBy || 'Team'}):`,
          '',
          ...(relevant.length ? relevant.map((l) => `- ${l}`) : ['(team notes are currently empty.)']),
          ...directivesBlock
        ].join('\n'),
        actions: [
          { type: 'copy-mcp', label: 'Copy MCP Config' },
          { type: 'external', label: 'Open IBM Cloud Projects', url: 'https://cloud.ibm.com/projects' }
        ],
        modelUsed: 'demo-mock'
      };
    }

    if (q.includes('mcp') || q.includes('bob') || q.includes('claude') || q.includes('cursor')) {
      return {
        reply: [
          'Your shared **Workplane MCP Server** is ready at `/mcp` (Streamable HTTP) with 8 tools including `list_projects_and_exports`, `get_project_outputs`, `get_team_notes`, `get_urgent_status`, and `get_team_skill`.',
          '',
          '1. Click **Work with AI** in the top header and copy the prompt into IBM Bob, Claude Code, Cursor or another agent.',
          '2. Download the `.bob/skills/` bundle zip (your enabled skills, such as `what-needs-attention`, `project-export-lookup` and `team-da-architect`).',
          noteHeedFooter ? `\n${noteHeedFooter}` : ''
        ].filter(Boolean).join('\n'),
        actions: [
          { type: 'copy-mcp', label: 'Copy MCP Config' },
          { type: 'open-connect-ai', label: 'Open Work with AI', tab: 'connect' }
        ],
        modelUsed: 'demo-mock'
      };
    }

    if (
      q.includes('practice') ||
      q.includes('practices') ||
      q.includes('guideline') ||
      q.includes('skill') ||
      q.includes('standard')
    ) {
      const enabledSkills = Array.isArray(contextData.skills) ? contextData.skills : [];
      const skillLines = enabledSkills.length
        ? enabledSkills.map((s) => `- **\`${s.name}\`** — ${s.summary || 'Team practice guide'}`)
        : ['- No extra skills enabled yet — enable skills in **Work with AI → Skills**.'];
      return {
        reply: [
          `Here is a summary of **${consoleTitle}**'s active engineering practices and workspace standards:`,
          '',
          `**Active team skills (${enabledSkills.length} enabled):**`,
          ...skillLines,
          '',
          '**Workspace Guardrails & Agent Kit:**',
          '- **Identity & Zero Static Keys:** Fail-closed ' + (config.passkeyMode ? 'passkey sign-in' : 'App ID / SAML auth') + ', IAM Access Groups (`Users` & `Admins`), and Code Engine Trusted Profile (`cr-token`).',
          '- **Auto-Generated Docs:** `/AGENTS.md`, `/DESIGN.md`, and `/WORKSPACE.md` mirror your live team notes, design tokens, and enabled skills.',
          noteHeedFooter ? `\n${noteHeedFooter}` : ''
        ].filter(Boolean).join('\n'),
        actions: [
          { type: 'open-connect-ai', label: 'Open Work with AI', tab: 'skills' },
          { type: 'external', label: 'Open team catalog in IBM Cloud Console', url: contextData.catalog?.teamCatalogUrl || 'https://cloud.ibm.com/content-mgmt/catalogs' }
        ],
        modelUsed: 'demo-mock'
      };
    }

    if (/\b(?:recommend\w*|das?|deployable|catalog|templates?)\b/.test(q)) {
      return {
        reply: [
          'Your private **team catalog** is ready — open **+ New project → Team catalog** to publish team offerings, or start from **IBM Cloud Catalog**:',
          '- **Enterprise Vibes Clubhouse** (`$0 Lite`) — AI studio + hosted site on Code Engine & COS Lite',
          '- **watsonx.ai Studio & Runtime** (`$0 Lite`) — Granite inference workspace',
          '- **VPC Landing Zone (Quickstart)** — multi-zone VPC & subnet foundation',
          noteHeedFooter ? `\n${noteHeedFooter}` : ''
        ].filter(Boolean).join('\n'),
        actions: [
          { type: 'open-new-project', label: 'Open + New project' },
          { type: 'external', label: 'Open team catalog in IBM Cloud Console', url: contextData.catalog?.teamCatalogUrl || 'https://cloud.ibm.com/content-mgmt/catalogs' }
        ],
        modelUsed: 'demo-mock'
      };
    }

    // The summary is for questions that ask for one, never what's left when nothing else matched.
    if (!/\b(?:summar\w+|overview|recap|status report|rundown|sum up)\b/.test(q)) return { reply: DEMO_NO_ANSWER, actions: [], modelUsed: 'demo-mock' };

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
        statusBlocks.length ? `**Status pulse:** ${statusBlocks.map((b) => `${b.badge} (${b.text})`).join(' · ')}` : '',
        noteHeedFooter
      ].filter(Boolean).join('\n'),
      actions: [
        { type: 'copy', label: 'Copy URL', value: firstUrl.startsWith('http') ? firstUrl : `https://${firstUrl}` },
        { type: 'external', label: 'Open in IBM Cloud Console', url: projects[0]?.consoleUrl || 'https://cloud.ibm.com/projects' },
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

  function personCapFor(consoleConfig) {
    const raw = consoleConfig?.aiMonthlyTokensPerPerson;
    if (Number.isInteger(raw) && raw >= 0) return raw;
    return Number.isInteger(config.aiMonthlyTokensPerPerson) ? config.aiMonthlyTokensPerPerson : 30000;
  }

  /**
   * This month's AI allowance for one person and the team.
   * personCap 0 means no personal cap; the team-wide stop always applies.
   */
  async function getAllowance(email, consoleConfig = null) {
    const usage = await store.getTokenUsage();
    const who = String(email || '').trim().toLowerCase();
    const mine = usage.byUser?.[who]?.totalTokens || 0;
    const personCap = personCapFor(consoleConfig);
    const teamLimit = config.watsonxMonthlyTokenLimit;
    const teamReached = usage.totalTokens >= teamLimit;
    const personReached = personCap > 0 && mine >= personCap;
    const now = new Date();
    const resetsOn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    return {
      month: usage.month,
      resetsOn,
      person: { email: who, used: mine, cap: personCap, reached: personReached },
      team: { used: usage.totalTokens, limit: teamLimit, reached: teamReached },
      blocked: teamReached ? 'team' : personReached ? 'person' : null
    };
  }

  function capError(allowance) {
    const resets = new Date(`${allowance.resetsOn}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
    const message =
      allowance.blocked === 'team'
        ? `Your team has used this month's shared AI allowance (${allowance.team.limit.toLocaleString('en-US')} tokens). Ask Workplane will be back on ${resets}.`
        : `You've used your AI allowance for this month (${allowance.person.cap.toLocaleString('en-US')} tokens). It resets on ${resets}; an Admin can raise it in Customize → AI.`;
    const err = httpError(429, message);
    err.code = allowance.blocked === 'team' ? 'ai_team_cap' : 'ai_person_cap';
    err.allowance = allowance;
    return err;
  }

  /** Models Ask may use: the supported list plus the deployment's own model and a fleet_policy default. */
  function allowedModels(consoleConfig = {}) {
    const list = [...SUPPORTED_MODELS];
    const extra = [config.watsonxModelId, consoleConfig?.fleetPolicy?.defaults?.['assistant.model']].filter(Boolean);
    for (const id of extra) if (!list.some((m) => m.id === id)) list.push({ id, label: id === config.watsonxModelId ? `${id} (deployment default)` : id });
    return list;
  }

  /** The model Ask uses: the Admin's (or Platform Team's) choice when it's allowed, else the deployment's. */
  function modelFor(consoleConfig = {}) {
    const chosen = String(consoleConfig?.aiModelId || '').trim();
    return chosen && allowedModels(consoleConfig).some((m) => m.id === chosen) ? chosen : config.watsonxModelId;
  }

  /**
   * With attachments, refuse before the model call when this question would likely go over what's left of the
   * person's or the team's allowance (the estimate counts the prompt plus the reply cap).
   */
  async function checkAttachmentFit(estimate, email, consoleConfig) {
    const allowance = await getAllowance(email, consoleConfig);
    const personLeft = allowance.person.cap > 0 ? allowance.person.cap - allowance.person.used : Infinity;
    const teamLeft = allowance.team.limit - allowance.team.used;
    const left = Math.min(personLeft, teamLeft);
    if (estimate <= left) return;
    const err = httpError(
      429,
      `This question with its attachments needs about ${estimate.toLocaleString('en-US')} tokens, but ${personLeft <= teamLeft ? 'you have' : 'your team has'} about ${Math.max(0, left).toLocaleString('en-US')} left this month. Remove an attachment or paste only the part that matters.`
    );
    err.code = 'ai_attachment_too_big';
    err.allowance = allowance;
    err.estimate = estimate;
    throw err;
  }

  async function chat({ prompt, history = [], contextData, email = '', detail = false, skill = null, attachments = null, mentionBlock = '' }) {
    const cleanPrompt = String(prompt || '').trim() || (skill ? `Run the ${skill.name} skill for our workspace.` : '');
    if (!cleanPrompt) throw httpError(400, 'Prompt is required.');
    if (cleanPrompt.length > 4000) throw httpError(400, 'Prompt is too long (max 4,000 characters).');
    if (!config.watsonxEnabled) throw httpError(400, 'watsonx.ai assistant is disabled.');

    // Check the allowance before any model call (sample replies count too, so demo mode shows the meter).
    await budgetLock.run(async () => {
      const allowance = await getAllowance(email, contextData?.consoleConfig);
      if (allowance.blocked) throw capError(allowance);
    });

    const attachmentBlock = `${mentionBlock || ''}${attachments?.block || ''}`;
    const attachmentUsage = attachments ? { count: attachments.count, bytes: attachments.bytes } : null;
    if (config.watsonxMock) {
      const maxTok = detail ? DETAIL_MAX_TOKENS : DEFAULT_MAX_TOKENS;
      if (attachments) await checkAttachmentFit(estimateTokens(cleanPrompt) + attachments.tokens + maxTok, email, contextData?.consoleConfig);
      const extraTokens = estimateTokens(mentionBlock);
      const mockedCard = contextData?.mockCards?.(cleanPrompt) || '';
      const mocked = mockedCard ? { reply: mockedCard, actions: [], modelUsed: 'demo-mock' } : skill ? mockSkillReply(skill, contextData, cleanPrompt) : mockChatReply(cleanPrompt, contextData);
      if (attachments) mocked.reply = `${attachments.items.map((i) => { const first = String(i.text || '').split('\n').map((l) => l.trim()).find(Boolean) || '(empty)'; return `I read **${i.name}**. It starts:\n\n> ${first.slice(0, 200)}`; }).join('\n\n')}\n\n${mocked.reply}`;
      const usage = await store.addTokenUsage(estimateTokens(cleanPrompt) + extraTokens + (attachments?.tokens || 0), estimateTokens(mocked.reply), { email, attachments: attachmentUsage });
      const actions = detail ? mocked.actions || [] : [...(mocked.actions || []), MORE_DETAIL_ACTION];
      return { ...mocked, actions, maxTokens: detail ? DETAIL_MAX_TOKENS : DEFAULT_MAX_TOKENS, usage, allowance: await getAllowance(email, contextData?.consoleConfig) };
    }

    const watsonxReady = Boolean(iamClient?.isConfigured() && (config.watsonxProjectId || project?.configured));
    const external = Boolean(aiProvider?.external);
    if (!external && !watsonxReady) {
      const err = httpError(503, "Ask Workplane can't reach watsonx.ai right now: this deployment has no watsonx.ai project or IAM access configured.", { expose: true });
      err.code = 'watsonx_unavailable';
      throw err;
    }

    const systemPrompt = await buildChatSystemPrompt(config, contextData, cleanPrompt, { skill, detail });
    const maxTokens = detail ? DETAIL_MAX_TOKENS : DEFAULT_MAX_TOKENS;
    const messages = [
      { role: 'system', content: systemPrompt },
      ...(Array.isArray(history) ? history.slice(-8) : [])
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) })),
      { role: 'user', content: `${cleanPrompt}${attachmentBlock}` }
    ];
    if (attachments) await checkAttachmentFit(messages.reduce((n, m) => n + approxTokens(m.content) + 4, 0) + maxTokens, email, contextData?.consoleConfig);

    // External AI (ai_provider = openai_compatible): on failure, fall back to watsonx.ai when allowed and configured.
    let result = null;
    let fellBack = false;
    if (external) {
      try {
        result = await aiProvider.complete({ messages, maxTokens });
      } catch (err) {
        if (config.aiFallbackToWatsonx === false || !watsonxReady) throw err;
        logError('External AI provider failed; Ask fell back to watsonx.ai', err);
        fellBack = true;
      }
    }
    if (!result) result = await viaWatsonx(messages, maxTokens, contextData);

    const { reply, modelUsed } = result;
    const inputTokens = result.inputTokens ?? messages.reduce((n, m) => n + estimateTokens(m.content), 16);
    const outputTokens = result.outputTokens ?? estimateTokens(reply);
    const usage = await store.addTokenUsage(inputTokens, outputTokens, { email, attachments: attachmentUsage });

    return {
      reply,
      modelUsed,
      provider: result.provider,
      ...(fellBack ? { fellBack: true } : {}),
      usage,
      maxTokens,
      allowance: await getAllowance(email, contextData?.consoleConfig),
      actions: [
        ...(detail ? [] : [MORE_DETAIL_ACTION]),
        { type: 'external', label: 'Open IBM Cloud Projects', url: 'https://cloud.ibm.com/projects' }
      ]
    };
  }

  async function viaWatsonx(messages, maxTokens, contextData) {
    let projectId = project ? await project.id() : config.watsonxProjectId;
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
          project_id: projectId,
          messages,
          parameters: { max_tokens: maxTokens, temperature: 0.2 }
        })
      });

    const wanted = modelFor(contextData?.consoleConfig);
    let modelUsed = replacedModels.get(wanted) || wanted;
    let res = await post(modelUsed);
    if (res.status === 404) {
      const alt = await findAvailableModel(modelUsed);
      if (alt) {
        replacedModels.set(wanted, alt);
        modelUsed = alt;
        res = await post(modelUsed);
      }
    }
    let detail = res.ok ? '' : await res.text().catch(() => '');
    if (!res.ok && project ) {
      // The project may have been deleted or made again since: this throws what to do, or gives the new one.
      const moved = await project.afterRefusal(res.status);
      if (moved) {
        projectId = moved;
        res = await post(modelUsed);
        detail = res.ok ? '' : await res.text().catch(() => '');
      }
    }
    if (!res.ok) {
      const err = upstreamError('watsonx.ai', res, { bodyText: detail, message: `watsonx.ai request failed (${res.status}).` });
      logError(`watsonx.ai chat failed (${res.status})`, Object.assign(new Error(detail.slice(0, 200)), { upstream: err.upstream }));
      throw err;
    }

    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content || data?.results?.[0]?.generated_text || 'No response generated.';
    return { reply, modelUsed, provider: 'watsonx', inputTokens: data?.usage?.prompt_tokens ?? null, outputTokens: data?.usage?.completion_tokens ?? null };
  }

  return {
    chat,
    getAllowance,
    allowedModels,
    modelFor,
    buildWorkspaceContext: (contextData, prompt = '', opts = {}) => buildWorkspaceContext(config, contextData, prompt, opts)
  };
}
