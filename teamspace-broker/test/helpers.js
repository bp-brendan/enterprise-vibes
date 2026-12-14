import { handleRequest } from '../src/index.js';

export const auth = (u = 'broker', p = 's3cret-pass') => 'Basic ' + btoa(`${u}:${p}`); // pragma: allowlist secret
export const identity = (iam = 'IBMid-123') => 'ibmcloud ' + btoa(JSON.stringify({ iam_id: iam }));

export async function call(env, method, path, { body, headers = {}, now, fetch } = {}) {
  const req = new Request('https://broker.example.com' + path, {
    method,
    headers: {
      authorization: auth(),
      'x-broker-api-version': '2.12',
      'x-broker-api-originating-identity': identity(),
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const res = await handleRequest(req, env, now ?? Date.UTC(2027, 0, 4), fetch);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

export const provisionBody = (plan = 'plan-std', account = 'acct-1', id = 'inst-1') => ({
  service_id: 'svc-1',
  plan_id: plan,
  organization_guid: 'org',
  space_guid: 'space',
  context: {
    platform: 'ibmcloud',
    account_id: account,
    crn: `crn:v1:bluemix:public:teamspace:us-south:a/${account}:${id}::`,
    resource_group_crn: `crn:v1:bluemix:public:resource-controller::a/${account}::resource-group:rg1`,
  },
  parameters: {},
});
