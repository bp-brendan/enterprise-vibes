import { RESPONSIVE_PROMPT_SHORT } from './responsive.js';
import { createDesignGate, getCarbonTemplate } from './carbon/index.js';
import { buildCarbonSystemPrompt, buildRepairPrompt, pickTemplateForPrompt, selectFamilies } from './carbon/prompt.js';
import { httpError, logError } from './errors.js';
import { createMutex } from './mutex.js';

export const SUPPORTED_GRANITE_MODELS = [
  {
    id: 'ibm/granite-3-3-8b-instruct',
    label: 'Granite 3.3 8B Instruct (Recommended)'
  },
  {
    id: 'ibm/granite-3-8b-instruct',
    label: 'Granite 3.0 8B Instruct'
  },
  {
    id: 'ibm/granite-3-2b-instruct',
    label: 'Granite 3.0 2B Instruct (Fast)'
  },
  {
    id: 'ibm/granite-4-h-small',
    label: 'Granite 4.0 H Small'
  }
];

const ALLOWED_MODEL_SET = new Set(SUPPORTED_GRANITE_MODELS.map((m) => m.id));

/**
 * Extracts updated file contents from Granite markdown/code responses.
 */
export function extractCodeFromReply(replyText, currentContent) {
  const text = String(replyText || '').trim();
  if (!text) {
    return { code: currentContent, summary: 'No changes returned by model.' };
  }

  const fenceMatch = text.match(/```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1]) {
    const code = fenceMatch[1].trimEnd();
    const summaryText = text.replace(fenceMatch[0], '').trim();
    return {
      code,
      summary: summaryText || 'Applied watsonx.ai Granite code update.'
    };
  }

  if (text.includes('<!doctype') || text.includes('<html') || text.includes('<style') || text.includes('<script')) {
    return {
      code: text,
      summary: 'Generated updated file with watsonx.ai Granite.'
    };
  }

  return {
    code: currentContent,
    summary: text
  };
}

export const MAX_VIBE_FILE_BYTES = 200 * 1024; // 200 KB
export const MAX_OUTPUT_TOKENS = 8192;
const MIN_OUTPUT_TOKENS = 256;

/** Conservative token estimate (~3 characters per token for code-heavy text). */
export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3);
}

export function createWatsonxClient(config, { iamClient, storage, fetchImpl = globalThis.fetch } = {}) {
  const budgetLock = createMutex();
  const designGate = createDesignGate(config);
  let reservedTokens = 0; // tokens reserved by in-flight requests in this process

  /**
   * Serialized budget check: reserves input estimate + output allowance so concurrent requests
   * cannot jointly overspend the monthly limit. Returns { reservation, maxTokens }.
   */
  async function reserveBudget(inputEstimate) {
    return budgetLock.run(async () => {
      const usage = await storage.getTokenUsage();
      const remaining = config.watsonxMonthlyTokenLimit - usage.totalTokens - reservedTokens;
      if (remaining <= 0) {
        throw httpError(
          429,
          `This month's free watsonx.ai allowance (${config.watsonxMonthlyTokenLimit} tokens) is used up. It resets on the 1st of next month.`
        );
      }
      const maxTokens = Math.min(MAX_OUTPUT_TOKENS, remaining - inputEstimate);
      if (maxTokens < MIN_OUTPUT_TOKENS) {
        throw httpError(
          429,
          `Not enough watsonx.ai allowance left this month for this request (about ${inputEstimate + MIN_OUTPUT_TOKENS} tokens needed, ${Math.max(0, remaining)} left). Try a smaller file or wait until the 1st of next month.`
        );
      }
      const reservation = inputEstimate + maxTokens;
      reservedTokens += reservation;
      return { reservation, maxTokens };
    });
  }

  async function callModel(selectedModel, messages, maxTokens) {
    const token = await iamClient.getAccessToken();
    const endpoint = `${config.watsonxUrl}/ml/v1/text/chat?version=2025-02-11`;
    const payload = {
      model_id: selectedModel,
      project_id: config.watsonxProjectId,
      messages,
      parameters: {
        max_tokens: maxTokens,
        temperature: 0.2
      }
    };

    let res;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      logError('watsonx.ai request failed', err);
      throw httpError(502, 'watsonx.ai could not be reached. Try again in a moment.', { expose: true });
    }

    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 300);
      } catch {
        // ignore
      }
      logError(`watsonx.ai inference error (${res.status})`, new Error(detail));
      if (res.status === 429) {
        throw httpError(429, 'watsonx.ai is rate limiting requests right now. Wait a minute and try again.');
      }
      if (res.status === 401 || res.status === 403) {
        throw httpError(
          502,
          'The AI assistant is not connected to its watsonx.ai project yet. In IBM Cloud, open the watsonx.ai project, add the studio trusted profile as an Editor collaborator, then try again.',
          { expose: true },
        );
      }
      throw httpError(502, `watsonx.ai could not complete the request (status ${res.status}). Try again in a moment.`, { expose: true });
    }

    const data = await res.json();
    const contentText = data?.choices?.[0]?.message?.content || data?.results?.[0]?.generated_text || '';
    const inputEstimate = messages.reduce((n, m) => n + estimateTokens(m.content), 16);
    const inputTokens = data?.usage?.prompt_tokens ?? data?.results?.[0]?.input_token_count ?? inputEstimate;
    const outputTokens = data?.usage?.completion_tokens ?? data?.results?.[0]?.generated_token_count ?? estimateTokens(contentText);
    const usage = await storage.addTokenUsage(inputTokens, outputTokens);
    return { contentText, usage };
  }

  async function generateEdit({ prompt, filePath, fileContent, modelId, template }) {
    if (!config.watsonxEnabled) {
      throw httpError(400, 'The AI assistant is turned off for this studio. The owner can turn it on in IBM Cloud Projects.');
    }

    const trimmedPrompt = String(prompt || '').trim();
    if (!trimmedPrompt) {
      throw httpError(400, 'Prompt is required');
    }
    if (trimmedPrompt.length > 4000) {
      throw httpError(400, 'Prompt is too long (max 4,000 characters).');
    }
    const targetPath = String(filePath || 'index.html').slice(0, 200);
    let content = String(fileContent || '');

    // Carbon mode: ground the model in Carbon components; optionally start from a Carbon template.
    const carbonMode = designGate.system === 'carbon' && /\.html?$/i.test(targetPath);
    let templateUsed = null;
    if (carbonMode && (template || !content.trim())) {
      const wanted = template ? String(template) : pickTemplateForPrompt(trimmedPrompt);
      const tpl = getCarbonTemplate(wanted);
      if (!tpl) throw httpError(400, `Unknown Carbon template "${String(template).slice(0, 40)}".`);
      content = tpl.html;
      templateUsed = tpl.name;
    } else if (template) {
      throw httpError(400, 'Carbon templates are only available when the studio runs in Carbon mode (design_system = carbon).');
    }

    if (Buffer.byteLength(content, 'utf8') > MAX_VIBE_FILE_BYTES) {
      throw httpError(
        400,
        `This file is too large for the AI assistant (max ${MAX_VIBE_FILE_BYTES / 1024} KB). Split it into smaller files or edit it by hand.`
      );
    }

    const selectedModel = ALLOWED_MODEL_SET.has(modelId) ? modelId : (ALLOWED_MODEL_SET.has(config.watsonxModelId) ? config.watsonxModelId : 'ibm/granite-3-3-8b-instruct');

    const families = carbonMode ? selectFamilies(trimmedPrompt, content) : [];
    const systemInstruction = carbonMode
      ? buildCarbonSystemPrompt({ targetPath, families })
      : [
          'You are Enterprise Vibes AI, an expert front-end web assistant running on IBM watsonx.ai.',
          `The user is editing "${targetPath}".`,
          'Return a brief 1-sentence summary of the change followed by a single fenced code block containing the complete updated file.',
          'Do not omit existing working sections unless asked.',
          ...(/\.html?$/i.test(targetPath) ? [RESPONSIVE_PROMPT_SHORT] : [])
        ].join(' ');
    const userMessage = `Current file (${targetPath}):\n\`\`\`\n${content}\n\`\`\`\n\nRequested change: ${trimmedPrompt}`;
    const inputEstimate = estimateTokens(systemInstruction) + estimateTokens(userMessage) + 16;
    const carbonInfo = (report, repaired) =>
      carbonMode
        ? {
            designReport: report,
            carbon: { components: families.map((f) => f.id), template: templateUsed, repaired }
          }
        : {};

    const { reservation, maxTokens } = await reserveBudget(inputEstimate);
    let firstReply;
    try {
      // Local demo / mock path when running without IBM Cloud watsonx.ai credentials
      if (config.watsonxMock || !config.watsonxProjectId) {
        const mockBanner = `<!-- watsonx.ai mock edit: ${trimmedPrompt.replace(/-->/g, '')} -->`;
        let updated = content;
        if (targetPath.endsWith('.html') || targetPath.endsWith('.htm')) {
          const footer = carbonMode
            ? `  ${mockBanner}\n  <cds-inline-notification kind="info" title="Vibe prompt applied" subtitle="${escapeHtml(trimmedPrompt)}" low-contrast></cds-inline-notification>\n</body>`
            : `  <footer style="box-sizing:border-box;max-width:100%;margin-top:2rem;padding:0.75rem 1rem;border-top:1px solid #393939;font:14px/1.4 monospace;color:#c6c6c6;overflow-wrap:anywhere;">${mockBanner} ✨ Vibe prompt applied: ${escapeHtml(trimmedPrompt)}</footer>\n</body>`;
          if (updated.includes('</body>')) {
            updated = updated.replace('</body>', footer);
          } else {
            updated = `${updated}\n${mockBanner}`;
          }
        } else {
          updated = `/* watsonx.ai mock edit: ${trimmedPrompt.replace(/\*\//g, '')} */\n${updated}`;
        }

        const estimatedInput = Math.ceil((trimmedPrompt.length + content.length) / 4);
        const estimatedOutput = Math.ceil(updated.length / 4);
        const usage = await storage.addTokenUsage(estimatedInput, estimatedOutput);
        return {
          modelId: selectedModel,
          mocked: true,
          code: updated,
          summary: `Demo mode: ${selectedModel} is not connected yet, so this is a simulated edit. Connect a watsonx.ai project in IBM Cloud Projects for real AI edits.`,
          usage,
          ...carbonInfo(carbonMode ? designGate.evaluate([[targetPath, updated]]) : null, false)
        };
      }

      const messages = [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userMessage }
      ];
      const { contentText, usage } = await callModel(selectedModel, messages, maxTokens);
      const extracted = extractCodeFromReply(contentText, content);
      firstReply = { messages, contentText, usage, extracted };
      if (!carbonMode) {
        return {
          modelId: selectedModel,
          mocked: false,
          code: extracted.code,
          summary: extracted.summary,
          usage
        };
      }
    } finally {
      reservedTokens = Math.max(0, reservedTokens - reservation);
    }

    // Carbon mode: validate; on errors, one repair round with the violations (counted against the budget).
    const { messages, contentText, extracted } = firstReply;
    let { usage } = firstReply;
    let code = extracted.code;
    let summary = extracted.summary;
    let report = designGate.evaluate([[targetPath, code]]);
    let repaired = false;
    if (report && report.errors > 0 && code !== content) {
      const repairMessages = [
        ...messages,
        { role: 'assistant', content: contentText },
        { role: 'user', content: buildRepairPrompt(report) }
      ];
      const repairEstimate = repairMessages.reduce((n, m) => n + estimateTokens(m.content), 16);
      let repairReservation = 0;
      try {
        const r = await reserveBudget(repairEstimate);
        repairReservation = r.reservation;
        const second = await callModel(selectedModel, repairMessages, r.maxTokens);
        usage = second.usage;
        const fixed = extractCodeFromReply(second.contentText, code);
        const fixedReport = designGate.evaluate([[targetPath, fixed.code]]);
        if (fixed.code !== code && fixedReport && fixedReport.errors <= report.errors) {
          code = fixed.code;
          report = fixedReport;
          repaired = true;
          summary = `${summary} (Carbon check: ${firstErrorsText(report)} after one repair round.)`;
        }
      } catch (err) {
        // Out of budget or a transient model failure: keep the first answer and its report.
        if (!err?.statusCode || err.statusCode >= 500 || err.statusCode === 429) {
          logError('Carbon repair round skipped', err);
        } else {
          throw err;
        }
      } finally {
        reservedTokens = Math.max(0, reservedTokens - repairReservation);
      }
    }
    return {
      modelId: selectedModel,
      mocked: false,
      code,
      summary,
      usage,
      ...carbonInfo(report, repaired)
    };
  }

  return {
    generateEdit,
    supportedModels: SUPPORTED_GRANITE_MODELS
  };
}

function firstErrorsText(report) {
  return report.errors === 0 ? 'all errors resolved' : `${report.errors} error(s) remain`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
