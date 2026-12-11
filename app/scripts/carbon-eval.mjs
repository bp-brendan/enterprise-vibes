#!/usr/bin/env node
// Carbon AI eval: runs app/test/carbon-eval/prompts.json through watsonx generateEdit in Carbon mode
// and reports the pass rate (0 validator errors AND the expected components used). NOT run in CI.
//
// Needs real watsonx.ai credentials and SPENDS REAL TOKENS from the monthly allowance:
//   WATSONX_PROJECT_ID=... IAM_API_KEY=... node app/scripts/carbon-eval.mjs [--limit 5] [--model ibm/granite-3-3-8b-instruct]
//     [--only signup-form,faq] [--enforce] [--out results.json]
// Optional: WATSONX_URL (default us-south). Token accounting uses a throwaway local store.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCarbonTemplate } from '../src/carbon/index.js';
import { loadConfig } from '../src/config.js';
import { createIamClient } from '../src/iam.js';
import { createStorage } from '../src/storage.js';
import { createWatsonxClient } from '../src/watsonx.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

async function main() {
  const base = loadConfig(process.env);
  if (!base.watsonxProjectId || !(base.iamApiKey || base.trustedProfileId)) {
    console.log('Skipping Carbon eval: set WATSONX_PROJECT_ID and IAM_API_KEY (or a trusted profile) to run it.');
    return;
  }
  const { prompts } = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'test', 'carbon-eval', 'prompts.json'), 'utf8'));
  const only = opt('only', '') ? new Set(opt('only', '').split(',')) : null;
  const selected = prompts.filter((p) => !only || only.has(p.id)).slice(0, Number(opt('limit', prompts.length)));

  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'carbon-eval-'));
  const config = {
    ...base,
    storageMode: 'local',
    localDataDir: dataDir,
    watsonxEnabled: true,
    watsonxMock: false,
    watsonxMonthlyTokenLimit: Number(opt('budget', 300000)),
    designSystem: 'carbon',
    designEnforcement: flag('enforce') ? 'enforce' : 'report'
  };
  const iamClient = createIamClient(config);
  const storage = createStorage(config, { iamClient });
  const watsonx = createWatsonxClient(config, { iamClient, storage });

  const results = [];
  try {
    for (const p of selected) {
      const fileContent = p.start.startsWith('template:') ? getCarbonTemplate(p.start.slice(9)).html : '';
      const t0 = Date.now();
      try {
        const r = await watsonx.generateEdit({ prompt: p.prompt, filePath: 'index.html', fileContent, modelId: opt('model', undefined) });
        const missing = p.expectTags.filter((tag) => !r.code.includes(`<${tag}`));
        const pass = r.designReport.errors === 0 && missing.length === 0;
        results.push({
          id: p.id,
          pass,
          errors: r.designReport.errors,
          warnings: r.designReport.warnings,
          repaired: r.carbon.repaired,
          missing,
          topViolations: r.designReport.violations.filter((v) => v.severity === 'error').slice(0, 3).map((v) => `${v.rule}: ${v.message}`),
          ms: Date.now() - t0
        });
        console.log(`${pass ? 'PASS' : 'FAIL'} ${p.id} errors=${r.designReport.errors} warnings=${r.designReport.warnings}${r.carbon.repaired ? ' (repaired)' : ''}${missing.length ? ` missing=${missing.join(',')}` : ''}`);
      } catch (err) {
        results.push({ id: p.id, pass: false, error: err.message, ms: Date.now() - t0 });
        console.log(`FAIL ${p.id} error=${err.message}`);
        if (err.statusCode === 429) break;
      }
    }
  } finally {
    const usage = await storage.getTokenUsage();
    const passed = results.filter((r) => r.pass).length;
    const summary = {
      model: opt('model', config.watsonxModelId),
      total: results.length,
      passed,
      passRate: results.length ? Math.round((passed / results.length) * 1000) / 10 : 0,
      repaired: results.filter((r) => r.repaired).length,
      tokensUsed: usage.totalTokens,
      results
    };
    console.log(`\nPass rate: ${summary.passRate}% (${passed}/${results.length}), repaired ${summary.repaired}, tokens ${usage.totalTokens}`);
    if (opt('out', '')) await fs.writeFile(opt('out', ''), `${JSON.stringify(summary, null, 2)}\n`);
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
