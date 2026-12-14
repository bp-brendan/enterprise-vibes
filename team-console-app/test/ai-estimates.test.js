import test from 'node:test';
import assert from 'node:assert/strict';
import { approxTokens, blendWithUsage, computeAiEstimates, OBSERVED_FULL_WEIGHT } from '../src/aiEstimates.js';
import { DEFAULT_MAX_TOKENS, DETAIL_MAX_TOKENS } from '../src/services/watsonx.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const CFG = { teamName: 'Team' };

function workspace({ projects = 1, notes = 'Be kind.', activity = 0, skills = [] } = {}) {
  return {
    consoleConfig: { title: 'Team', apps: [{ id: 'a', name: 'Billing', url: 'https://billing.example' }] },
    projects: Array.from({ length: projects }, (_, i) => ({
      id: `p${i}`,
      name: `project-${i}`,
      region: 'us-south',
      statusLabel: 'Deployed',
      configCount: 2,
      outputs: Array.from({ length: 6 }, (_, k) => ({ key: `output_${k}`, value: `https://p${i}-${k}.example.com/endpoint/path` }))
    })),
    skills,
    notes: { markdown: notes },
    statusPulse: { blocks: [] },
    recentActivity: Array.from({ length: activity }, (_, i) => ({ at: '2026-12-01T10:00:00Z', action: 'deploy-config', actor: 'Ana', detail: `Deployed config ${i} of project-0 to us-south` }))
  };
}

test('approxTokens is close to word pieces, not raw characters', () => {
  assert.equal(approxTokens(''), 0);
  assert.equal(approxTokens('the team notes'), 3);
  assert.ok(approxTokens('internationalization') > 1, 'long words split');
  assert.ok(approxTokens('https://p0-1.example.com/endpoint') >= 8, 'URLs cost more than their words');
  const prose = 'Deploy the config to us-south after the freeze ends on Thursday.';
  const n = approxTokens(prose);
  assert.ok(n >= prose.length / 6 && n <= prose.length / 3, `prose ≈ chars/4 (${n} for ${prose.length} chars)`);
});

test('the estimate grows with the workspace context (projects, notes, activity)', async () => {
  const small = await computeAiEstimates(CFG, workspace());
  const big = await computeAiEstimates(CFG, workspace({ projects: 6, notes: 'Always tag resources with the cost centre. '.repeat(40), activity: 20 }));
  assert.ok(big.ask.promptTokens > small.ask.promptTokens + 300, `${big.ask.promptTokens} vs ${small.ask.promptTokens}`);
  assert.equal(small.ask.tokens, small.ask.promptTokens + DEFAULT_MAX_TOKENS);
  assert.equal(small.ask.detailTokens, small.ask.promptTokens + DETAIL_MAX_TOKENS);
  assert.ok(small.ask.range[0] <= small.ask.tokens && small.ask.tokens <= small.ask.range[1]);
});

test('each skill is priced from its own SKILL.md, and step-by-step skills per step', async () => {
  const skills = [
    { name: 'short-skill', summary: 'Tiny', content: '# Short\nSay hi.' },
    { name: 'resource-audit', summary: 'Audit', content: `# Audit\n## Uses\n- deployed resources\n- IBM Cloud status\n${'Check every resource carefully and list it. '.repeat(30)}` },
    {
      name: 'onboard',
      summary: 'Steps',
      content: '# Onboard',
      steps: [
        { title: 'Open Work with AI', prompt: 'Explain how to connect an agent.' },
        { title: 'Make a token', prompt: 'Explain MCP tokens.' },
        { title: 'Try it', prompt: 'Suggest a first question.' }
      ]
    }
  ];
  const est = await computeAiEstimates(CFG, workspace({ skills }));
  const by = Object.fromEntries(est.skills.map((s) => [s.name, s]));
  assert.ok(by['resource-audit'].tokens > by['short-skill'].tokens, 'a longer skill body costs more');
  assert.equal(est.skills[0].name, by.onboard.tokens > by['resource-audit'].tokens ? 'onboard' : 'resource-audit', 'heaviest first');
  assert.equal(by.onboard.steps, 3);
  assert.equal(by.onboard.perStep.length, 3);
  assert.equal(by.onboard.tokens, by.onboard.perStep.reduce((a, b) => a + b, 0));
  assert.ok(by['short-skill'].tokens > est.ask.promptTokens, 'a skill run carries the shared context too');
  assert.equal(est.skillRun, Math.round(est.skills.reduce((a, s) => a + s.tokens, 0) / 3));
});

test('observed usage blends in, then takes over; sample replies never count', async () => {
  const computed = await computeAiEstimates(CFG, workspace());
  const none = blendWithUsage(computed, { requests: 0, totalTokens: 0 });
  assert.equal(none.basis, 'computed');
  assert.equal(none.perQuestion, computed.ask.tokens);
  assert.equal(none.observed, null);
  assert.equal(none.mcpSpendsTokens, false);

  const half = blendWithUsage(computed, { requests: OBSERVED_FULL_WEIGHT / 2, totalTokens: (OBSERVED_FULL_WEIGHT / 2) * 5000 });
  assert.equal(half.basis, 'blended');
  assert.equal(half.observed.avgTokens, 5000);
  assert.equal(half.perQuestion, Math.round(0.5 * 5000 + 0.5 * computed.ask.tokens));

  const full = blendWithUsage(computed, { requests: 40, totalTokens: 40 * 2500 });
  assert.equal(full.basis, 'observed');
  assert.equal(full.perQuestion, 2500);

  assert.equal(blendWithUsage(computed, { requests: 40, totalTokens: 400 }, { mock: true }).basis, 'computed');
});

test('HTTP: GET /api/ai/estimates is Admin-only and carries no emails', async () => {
  const srv = await startServer({ ...PROD_ENV, WATSONX_MOCK: 'true' }, { iamService: fakeIamService() });
  try {
    await srv.store.addTokenUsage(4000, 400, { email: 'user@corp.example' });
    const user = await fetch(`${srv.baseUrl}/api/ai/estimates`, { headers: { Cookie: srv.cookieFor('user@corp.example') } });
    assert.equal(user.status, 403);
    const res = await fetch(`${srv.baseUrl}/api/ai/estimates`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.doesNotMatch(text, /@corp\.example/);
    const est = JSON.parse(text);
    assert.ok(est.ask.promptTokens > 100);
    assert.ok(est.perQuestion > DEFAULT_MAX_TOKENS);
    assert.equal(est.basis, 'computed', 'sample replies in mock mode are not real usage');
    assert.ok(Array.isArray(est.skills));
  } finally {
    await srv.close();
  }
});
