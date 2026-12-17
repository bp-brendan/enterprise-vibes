/**
 * Whom each passkey account goes back to. Whoever opens an invite link becomes the person it's for, so an Admin can have a
 * way in as someone else; when they lose the role, everyone who goes back to them is reset unless an Admin vouches for them.
 *
 * On the account: invitedBy { email, name, chain, vouched }. `email` and `name`: the Admin whose link was used, or who vouched
 * last (`vouched`). `chain`: that Admin, whoever they go back to, and so on, nearest first. It's kept on the account, so that
 * taking away someone in between doesn't hide whom the first one let in.
 *
 * Only this file knows those fields, and only `write` sets them (a test checks). Nothing ever takes an address out of a
 * chain, except an Admin vouching about that very person.
 */

function write(account, by) {
  account.invitedBy = by && { ...by, chain: [...new Set(by.chain)].filter((email) => email !== account.email) };
}

/** Everyone this account goes back to, nearest first. */
export function chainOf(doc, account) {
  const by = account?.invitedBy;
  if (!by) return [];
  if (by.chain) return by.chain;
  // Saved before accounts kept the chain: what the accounts still there say.
  const chain = new Set();
  for (let next = by; next && !chain.has(next.email); next = doc.accounts.find((a) => a.email === next.email)?.invitedBy) {
    chain.add(next.email);
    for (const email of next.chain || []) chain.add(email);
  }
  return [...chain];
}

/** Before an account goes: the ones saved without a chain get theirs while it can still be told. */
export function keepChains(doc) {
  for (const a of doc.accounts) if (a.invitedBy && !a.invitedBy.chain) write(a, { ...a.invitedBy, chain: chainOf(doc, a) });
}

/** They used this Admin's invite link. */
export function cameThrough(doc, account, { email, name }) {
  const from = doc.accounts.find((a) => a.email === email);
  write(account, { email, name, chain: [email, ...chainOf(doc, from), ...chainOf(doc, account)] });
}

/** Someone who may say for others that it's really them: { email, name, chain }, as they are now. */
export const voucher = (doc, account, name) => ({ email: account.email, name, chain: [account.email, ...chainOf(doc, account)] });

/** Whether they can vouch when `about` goes: not for whom they let in themselves, nor when they go back to `about` too. */
export const canVouch = (by, about) => !by.chain.includes(about);

/** `by` vouches for this account, as `about` goes: from now on it goes back to `by`, and to everyone it did except `about`. */
export function vouchFor(doc, account, by, about) {
  if (!canVouch(by, about)) throw new Error('They can’t vouch');
  write(account, { email: by.email, name: by.name, vouched: true, chain: [...by.chain, ...chainOf(doc, account).filter((email) => email !== about)] });
}

/** Who goes back to this person, nearest first: [{ email, by, vouched }]. */
export function invitedThrough(doc, email) {
  return doc.accounts
    .filter((a) => a.email !== email && a.passkeys.length)
    .map((a) => ({ far: chainOf(doc, a).indexOf(email), who: { email: a.email, by: a.invitedBy?.email, ...(a.invitedBy?.vouched ? { vouched: true } : {}) } }))
    .filter((p) => p.far >= 0)
    .sort((a, b) => a.far - b.far)
    .map((p) => p.who);
}

/**
 * For Manage team: { invitedBy: { email, name, admin, via, vouched } or null }. `admin`: still one (`admins`: a Set of
 * addresses). `via`: the nearest one further back who isn't.
 */
export function inviterOf(doc, account, admins) {
  const by = account?.invitedBy;
  if (!by) return { invitedBy: null };
  const via = chainOf(doc, account).find((email) => !admins.has(email));
  return { invitedBy: { email: by.email, name: by.name, admin: admins.has(by.email), ...(via && via !== by.email ? { via } : {}), ...(by.vouched ? { vouched: true } : {}) } };
}
