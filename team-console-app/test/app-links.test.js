import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDirectAppLinks, crnRegion, isStockAppUrl, resolveAppUrl } from '../src/appLinks.js';
import { DEFAULT_APPS } from '../src/defaults.js';

const CRN_TOK = 'crn:v1:bluemix:public:watsonx-orchestrate:jp-tok:a/0123456789abcdef0123456789abcdef:11111111-2222-3333-4444-555555555555::';

test('watsonx.ai and watsonx.governance open the IBM watsonx host for each region', () => {
  const want = {
    'us-south': 'https://dataplatform.cloud.ibm.com/wx/home',
    'eu-de': 'https://eu-de.dataplatform.cloud.ibm.com/wx/home',
    'eu-gb': 'https://eu-gb.dataplatform.cloud.ibm.com/wx/home',
    'jp-tok': 'https://jp-tok.dataplatform.cloud.ibm.com/wx/home',
    'au-syd': 'https://au-syd.dai.cloud.ibm.com/wx/home',
    'ca-tor': 'https://ca-tor.dai.cloud.ibm.com/wx/home',
    'br-sao': 'https://dataplatform.cloud.ibm.com/wx/home'
  };
  for (const [region, url] of Object.entries(want)) {
    assert.equal(resolveAppUrl('watsonx-ai', { region }), `${url}?context=wx`, region);
    assert.equal(resolveAppUrl('watsonx-governance', { region }), url, region);
  }
});

test('watsonx Orchestrate and watsonx.data open their regional web apps, with a us-south fallback', () => {
  assert.equal(resolveAppUrl('watsonx-orchestrate', { region: 'eu-gb' }), 'https://eu-gb.watson-orchestrate.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-orchestrate', { region: 'ca-tor' }), 'https://ca-tor.watson-orchestrate.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-orchestrate', { region: 'eu-es' }), 'https://us-south.watson-orchestrate.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-orchestrate', {}), 'https://us-south.watson-orchestrate.cloud.ibm.com/');
  assert.equal(crnRegion(CRN_TOK), 'jp-tok');
  assert.equal(resolveAppUrl('watsonx-orchestrate', { region: 'us-south', orchestrateCrn: CRN_TOK }), 'https://jp-tok.watson-orchestrate.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-orchestrate', { region: 'eu-de', orchestrateCrn: 'junk' }), 'https://eu-de.watson-orchestrate.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-data', { region: 'EU-DE' }), 'https://eu-de.lakehouse.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-data', { region: 'us-east' }), 'https://us-east.lakehouse.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-data', { region: 'au-syd' }), 'https://us-south.lakehouse.cloud.ibm.com/');
  assert.equal(resolveAppUrl('watsonx-code-assistant', { region: 'eu-de' }), 'https://cloud.ibm.com/docs/watsonx-code-assistant');
  assert.equal(resolveAppUrl('ibm-paver', { region: 'eu-de' }), '');
});

test('untouched tiles (old console overview or any region link) follow the region; team edits stay', () => {
  const apps = applyDirectAppLinks([
    { id: 'watsonx-data', url: 'https://cloud.ibm.com/watsonx/overview' },
    { id: 'watsonx-ai', url: 'https://dataplatform.cloud.ibm.com/wx/home/' },
    { id: 'watsonx-orchestrate', url: `https://cloud.ibm.com/services/watsonx-orchestrate/${encodeURIComponent(CRN_TOK)}` },
    { id: 'watsonx-governance', url: 'https://example.com/our-governance' },
    { id: 'ibm-paver', url: 'https://paver.ibm.com/' }
  ], { region: 'eu-gb' });
  assert.deepEqual(apps.map((a) => a.url), [
    'https://eu-gb.lakehouse.cloud.ibm.com/',
    'https://eu-gb.dataplatform.cloud.ibm.com/wx/home?context=wx',
    'https://eu-gb.watson-orchestrate.cloud.ibm.com/',
    'https://example.com/our-governance',
    'https://paver.ibm.com/'
  ]);
  assert.equal(isStockAppUrl('watsonx-ai', 'https://example.com'), false);
  assert.equal(isStockAppUrl('watsonx-ai', 'https://dataplatform.cloud.ibm.com/wx/home'), true, 'pre-1.6.0 watsonx.ai link');
  assert.equal(isStockAppUrl('watsonx-ai', 'https://eu-de.dataplatform.cloud.ibm.com/wx/home'), false);
  assert.equal(applyDirectAppLinks(null), null);
});

test('no bundled app tile opens the IBM Cloud watsonx overview, and defaults are us-south links', () => {
  for (const a of DEFAULT_APPS) {
    assert.notEqual(a.url.replace(/\/+$/, ''), 'https://cloud.ibm.com/watsonx/overview', a.id);
    const direct = resolveAppUrl(a.id);
    if (direct) assert.equal(a.url, direct, a.id);
  }
});
