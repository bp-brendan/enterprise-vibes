import { httpError } from './errors.js';

/**
 * Inputs Workplane sets because of what its deploy trusted profile can't do. Context-based restriction (CBR) zones and
 * rules are account-level and the profile has no role for them, so a template that can leave them out (`enable_cbr`)
 * deploys with them off. People see that before they start, and an Admin can still turn the rule on in IBM Cloud
 * Projects with their own access. Templates without the input, and deploys without the profile, are left alone.
 */
export const NETWORK_RULE_KEY = 'enable_cbr';
export const NETWORK_RULE_NOTE = "No network rule (CBR): Workplane's deploy profile can't create account-level rules, so this deploys without one and IAM alone limits access. To add it later, an Admin sets enable_cbr to true in IBM Cloud Projects and deploys with their own access.";

const isOn = (value) => value === true || String(value).trim().toLowerCase() === 'true';

function networkRuleInput(item, config) {
  if (!config?.projectDeployTrustedProfileId || item?.deployTarget !== 'your-group') return null;
  return (Array.isArray(item.variables) ? item.variables : []).find((v) => v?.key === NETWORK_RULE_KEY && !v.sensitive) || null;
}

/** The item with its network rule input set to off, locked and visible, and `deployProfileNote` saying why. */
export function withDeployProfileInputs(item, config = {}) {
  if (!networkRuleInput(item, config)) return item;
  return {
    ...item,
    deployProfileNote: NETWORK_RULE_NOTE,
    variables: item.variables.map((v) => {
      if (v?.key !== NETWORK_RULE_KEY) return v;
      const { defaultTooLarge: _d, ...rest } = v;
      return { ...rest, default: false, hasDefault: true, readOnly: true, hidden: false, deployProfileLocked: true, description: NETWORK_RULE_NOTE };
    })
  };
}

/**
 * The values to send for those inputs, and the request's inputs without them. Asking for the network rule is refused
 * here with the reason, rather than failing halfway through the deploy in IBM Cloud.
 */
export function deployProfileInputs(item, inputs, config = {}) {
  const rest = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? { ...inputs } : {};
  if (!networkRuleInput(item, config)) return { rest, fill: {} };
  if (NETWORK_RULE_KEY in rest) {
    if (isOn(rest[NETWORK_RULE_KEY])) {
      throw httpError(400, `${item.label || item.name || 'This template'} can't create its network rule (enable_cbr) from Workplane: the deploy profile has no access to account-level rules. Leave it off, or have an Admin deploy it in IBM Cloud Projects with their own access.`);
    }
    delete rest[NETWORK_RULE_KEY];
  }
  return { rest, fill: { [NETWORK_RULE_KEY]: false }, note: NETWORK_RULE_NOTE };
}

/**
 * Deploy / Deploy again on a configuration that uses Workplane's deploy profile: when its template has the network rule
 * input (`hasInput`, or the input is set), it must be explicitly off, for Admins too. Workplane doesn't change the value
 * itself: the Projects API doesn't document whether updating one input keeps the others (secrets included).
 */
export function checkConfigNetworkRule(inputs, { hasInput = false, label = 'This project', consoleUrl = '' } = {}) {
  const given = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? inputs : {};
  const value = given[NETWORK_RULE_KEY];
  if (!(NETWORK_RULE_KEY in given) && !hasInput) return;
  if (value === false || String(value).trim().toLowerCase() === 'false') return;
  throw httpError(409, `${label} would create an account-level network rule (CBR), which Workplane's deploy profile can't do, so the deploy would fail partway. An Admin edits its configuration in IBM Cloud Projects (${consoleUrl || 'https://cloud.ibm.com/projects'}): set the input enable_cbr to false and save (if the input isn't there, update the configuration to the template's latest version first), then choose Deploy here again. To keep the network rule, deploy it there with your own access instead of Workplane's deploy profile.`);
}
