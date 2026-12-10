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

export function createWatsonxClient(config, { iamClient, storage, fetchImpl = globalThis.fetch } = {}) {
  async function generateEdit({ prompt, filePath, fileContent, modelId }) {
    if (!config.watsonxEnabled) {
      throw new Error('watsonx.ai integration is disabled (WATSONX_ENABLED=false)');
    }

    const trimmedPrompt = String(prompt || '').trim();
    if (!trimmedPrompt) {
      throw new Error('Prompt is required');
    }

    const selectedModel = ALLOWED_MODEL_SET.has(modelId) ? modelId : (ALLOWED_MODEL_SET.has(config.watsonxModelId) ? config.watsonxModelId : 'ibm/granite-3-3-8b-instruct');
    const usageBefore = await storage.getTokenUsage();
    if (usageBefore.totalTokens >= config.watsonxMonthlyTokenLimit) {
      const err = new Error(`Monthly watsonx.ai Lite token limit (${config.watsonxMonthlyTokenLimit}) reached. Reset occurs on the 1st of next month.`);
      err.statusCode = 429;
      throw err;
    }

    // Local demo / mock path when running without IBM Cloud watsonx.ai credentials
    if (config.watsonxMock || !config.watsonxProjectId) {
      const mockBanner = `<!-- watsonx.ai mock edit: ${trimmedPrompt.replace(/-->/g, '')} -->`;
      let updated = fileContent || '';
      if (filePath.endsWith('.html') || filePath.endsWith('.htm')) {
        if (updated.includes('</body>')) {
          updated = updated.replace(
            '</body>',
            `  <footer style="margin-top:2rem;padding:0.75rem 1rem;border-top:1px solid #393939;font:12px/1.4 monospace;color:#c6c6c6;">${mockBanner} ✨ Vibe prompt applied: ${escapeHtml(trimmedPrompt)}</footer>\n</body>`
          );
        } else {
          updated = `${updated}\n${mockBanner}`;
        }
      } else {
        updated = `/* watsonx.ai mock edit: ${trimmedPrompt} */\n${updated}`;
      }

      const estimatedInput = Math.ceil((trimmedPrompt.length + (fileContent || '').length) / 4);
      const estimatedOutput = Math.ceil(updated.length / 4);
      const usage = await storage.addTokenUsage(estimatedInput, estimatedOutput);
      return {
        modelId: selectedModel,
        mocked: true,
        code: updated,
        summary: `Mocked ${selectedModel} preview (set WATSONX_PROJECT_ID + IBM Cloud IAM credentials for live inference).`,
        usage
      };
    }

    const token = await iamClient.getAccessToken();
    const endpoint = `${config.watsonxUrl}/ml/v1/text/chat?version=2025-02-11`;

    const systemInstruction = [
      'You are Enterprise Vibes AI, an expert front-end web assistant running on IBM watsonx.ai.',
      `The user is editing "${filePath}".`,
      'Return a brief 1-sentence summary of the change followed by a single fenced code block containing the complete updated file.',
      'Do not omit existing working sections unless asked.'
    ].join(' ');

    const payload = {
      model_id: selectedModel,
      project_id: config.watsonxProjectId,
      messages: [
        { role: 'system', content: systemInstruction },
        {
          role: 'user',
          content: `Current file (${filePath}):\n\`\`\`\n${fileContent}\n\`\`\`\n\nRequested change: ${trimmedPrompt}`
        }
      ],
      parameters: {
        max_tokens: 2048,
        temperature: 0.2
      }
    };

    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`watsonx.ai inference error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    const contentText = data?.choices?.[0]?.message?.content || data?.results?.[0]?.generated_text || '';
    const inputTokens = data?.usage?.prompt_tokens ?? data?.results?.[0]?.input_token_count ?? 0;
    const outputTokens = data?.usage?.completion_tokens ?? data?.results?.[0]?.generated_token_count ?? 0;
    const usage = await storage.addTokenUsage(inputTokens, outputTokens);
    const extracted = extractCodeFromReply(contentText, fileContent);

    return {
      modelId: selectedModel,
      mocked: false,
      code: extracted.code,
      summary: extracted.summary,
      usage
    };
  }

  return {
    generateEdit,
    supportedModels: SUPPORTED_GRANITE_MODELS
  };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
