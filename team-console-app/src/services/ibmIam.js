import { httpError, logError } from '../errors.js';
import { plainText, keepUpstream, upstreamError } from '../upstream.js';

const PAGE_SIZE = 100; // members read of an access group

const DEMO_MEMBERS = [
  { iamId: 'IBMid-6620001BF', email: 'alex@workplane.example', name: 'Alex B.', role: 'admin', status: 'ACTIVE' },
  { iamId: 'IBMid-6620002MK', email: 'maya@workplane.example', name: 'Maya K.', role: 'admin', status: 'ACTIVE' },
  { iamId: 'IBMid-6620003PR', email: 'priya@workplane.example', name: 'Priya R.', role: 'user', status: 'ACTIVE' },
  { iamId: 'IBMid-6620004MD', email: 'marcus@workplane.example', name: 'Marcus D.', role: 'user', status: 'ACTIVE' },
  { iamId: 'IBMid-6620005EV', email: 'elena@workplane.example', name: 'Elena V.', role: 'user', status: 'ACTIVE' },
  { iamId: 'IBMid-6620006DT', email: 'devon@workplane.example', name: 'Devon T.', role: 'user', status: 'ACTIVE' }
];

const DEMO_ACCOUNT_USERS = [
  ...DEMO_MEMBERS,
  { iamId: 'IBMid-6620007SL', email: 'samira@workplane.example', name: 'Samira L.', role: 'none', status: 'ACTIVE' },
  { iamId: 'IBMid-6620008JW', email: 'jordan@workplane.example', name: 'Jordan W.', role: 'none', status: 'ACTIVE' }
];

function safeAvatarUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]{1,220000}$/.test(val)) return val;
  if (val.length <= 300) {
    try {
      const u = new URL(val);
      if (u.protocol === 'https:') return u.toString();
    } catch {
      // ignore invalid URL
    }
  }
  return '';
}

function computeInitials(name, email) {
  const parts = String(name || email || 'User').trim().split(/[\s@._-]+/).filter(Boolean);
  return parts.length >= 2
    ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
    : String(parts[0] || 'TC').slice(0, 2).toUpperCase();
}

export const INVITES_OFF_MESSAGE =
  'Invites are off in this deployment. You can add people who already have access to this IBM Cloud account; ask an account administrator to invite anyone new.';

function iamUnavailableError(what) {
  const err = httpError(503, `Can't reach IBM Cloud ${what} right now.`, { expose: true });
  err.code = 'iam_unavailable';
  return err;
}

export function createIamService(config, { iamClient, fetchImpl = globalThis.fetch } = {}) {
  const demoMembers = structuredClone(DEMO_MEMBERS);
  const invitesEnabled = config.invitesEnabled !== false;
  // Team (access group) operations need IAM credentials and the Users group; nothing falls back to sample people outside demo mode.
  const teamReady = () => Boolean(iamClient?.isConfigured() && config.usersAccessGroupId);

  function refuseInvite(email) {
    const err = httpError(403, INVITES_OFF_MESSAGE);
    err.code = 'invites_disabled';
    err.email = email;
    return err;
  }

  async function iamFetch(url, options = {}) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    return res;
  }

  async function listAccountUsers() {
    if (config.demoMode) {
      return structuredClone(DEMO_ACCOUNT_USERS);
    }
    if (!iamClient?.isConfigured() || !config.accountId) {
      throw iamUnavailableError('user management');
    }
    try {
      const res = await iamFetch(`${config.userManagementApiUrl}/v2/accounts/${encodeURIComponent(config.accountId)}/users?limit=100`);
      if (!res.ok) throw upstreamError('IBM Cloud User Management', res, { bodyText: await res.text().catch(() => ''), message: `User Management list users failed (${res.status})` });
      const data = await res.json();
      const resources = Array.isArray(data?.resources) ? data.resources : [];
      return resources.map((u) => ({
        iamId: u.iam_id,
        email: String(u.email || u.user_id || '').toLowerCase(),
        name: [u.firstname, u.lastname].filter(Boolean).join(' ') || u.email || u.iam_id,
        status: u.state || 'ACTIVE',
        avatarUrl: safeAvatarUrl(u.photo || u.avatar || '')
      }));
    } catch (err) {
      logError('User Management listAccountUsers failed', err);
      throw keepUpstream(iamUnavailableError('user management'), err);
    }
  }

  async function readGroup(groupId) {
    const res = await iamFetch(`${config.iamGroupsApiUrl}/v2/groups/${encodeURIComponent(groupId)}/members?type=user&limit=${PAGE_SIZE}`);
    if (!res.ok) {
      throw upstreamError('IAM Access Groups', res, { bodyText: await res.text().catch(() => ''), message: `IAM listGroupMembers failed (${res.status})` });
    }
    return res.json();
  }

  async function listGroupMembers(groupId) {
    if (!groupId) return [];
    const data = await readGroup(groupId);
    return Array.isArray(data?.members) ? data.members : [];
  }

  async function listTeam(userAvatars = {}) {
    const avatars = userAvatars && typeof userAvatars === 'object' ? userAvatars : {};
    if (!config.demoMode && !teamReady()) {
      throw iamUnavailableError('access groups');
    }
    if (config.demoMode) {
      return {
        usersGroupId: config.usersAccessGroupId || 'AccessGroupId-demo-users',
        adminsGroupId: config.adminsAccessGroupId || 'AccessGroupId-demo-admins',
        members: demoMembers.map((m) => {
          const emailLower = String(m.email || '').toLowerCase();
          return {
            ...m,
            initials: computeInitials(m.name, m.email),
            avatarUrl: safeAvatarUrl(avatars[emailLower] || m.avatarUrl || '')
          };
        })
      };
    }

    let usersRaw;
    let adminsRaw;
    try {
      [usersRaw, adminsRaw] = await Promise.all([
        listGroupMembers(config.usersAccessGroupId),
        listGroupMembers(config.adminsAccessGroupId)
      ]);
    } catch (err) {
      logError('IAM access group listing failed', err);
      // Keep what IAM said (status, IDs; outage or explicit 403) so sign-in checks can tell an outage from a denial.
      if (err?.outage) throw err;
      throw keepUpstream(iamUnavailableError('access groups'), err);
    }
    // Names and photos are a nicety: without them, members still show by IAM ID.
    const accountUsers = await listAccountUsers().catch(() => []);

    const userMap = new Map(accountUsers.map((u) => [u.iamId, u]));
    const adminIds = new Set(adminsRaw.map((m) => m.iam_id));
    const mergedIds = new Set([...usersRaw.map((m) => m.iam_id), ...adminsRaw.map((m) => m.iam_id)]);

    const members = Array.from(mergedIds).map((iamId) => {
      const acct = userMap.get(iamId);
      const raw = adminsRaw.find((m) => m.iam_id === iamId) || usersRaw.find((m) => m.iam_id === iamId);
      const email = acct?.email || raw?.email || iamId;
      const name = acct?.name || raw?.name || iamId;
      const emailLower = String(email || '').toLowerCase();
      return {
        iamId,
        email,
        name,
        initials: computeInitials(name, email),
        avatarUrl: safeAvatarUrl(avatars[emailLower] || acct?.avatarUrl || ''),
        role: adminIds.has(iamId) ? 'admin' : 'user',
        status: acct?.status || 'ACTIVE'
      };
    });

    return {
      usersGroupId: config.usersAccessGroupId,
      adminsGroupId: config.adminsAccessGroupId,
      members
    };
  }

  // The IAM id each email last resolved to, so sign-in checks can key their outage grace cache by IAM id.
  const iamIds = new Map();
  const iamIdFor = (email) => iamIds.get(String(email || '').trim().toLowerCase()) || '';

  async function resolveMembership(email) {
    const m = await resolveMember(email);
    const target = String(email || '').trim().toLowerCase();
    if (m.iamId) iamIds.set(target, m.iamId);
    else iamIds.delete(target);
    if (iamIds.size > 5000) iamIds.delete(iamIds.keys().next().value);
    return m.role;
  }

  /** { role, iamId } for an email: 'admin', 'user' or 'none'. Throws when IAM can't be asked. */
  async function resolveMember(email) {
    const target = String(email || '').trim().toLowerCase();
    if (!target) return { role: 'none', iamId: '' };
    if (config.adminEmails.includes(target)) return { role: 'admin', iamId: '' };
    if (config.demoMode) {
      const m = demoMembers.find((x) => x.email.toLowerCase() === target);
      if (!m) return { role: 'user', iamId: '' };
      return { role: m.role === 'admin' ? 'admin' : 'user', iamId: m.iamId };
    }
    // Fail closed: sample members never grant access outside demo mode.
    if (!teamReady()) return { role: 'none', iamId: '' };
    const team = await listTeam();
    const match = team.members.find((m) => String(m.email || '').toLowerCase() === target);
    if (!match) return { role: 'none', iamId: '' };
    return { role: match.role === 'admin' ? 'admin' : 'user', iamId: match.iamId || '' };
  }

  /**
   * True only when IBM Cloud is certain that this person is in neither access group. listTeam() makes do without names and
   * addresses when User Management doesn't answer, which is fine for showing a list but can hide someone. Here that, a
   * member nobody can put an address to, or a group that isn't there whole (no `members`, a next page, or another number
   * of them than IBM Cloud counts) means "not certain". Throws when IAM can't be asked.
   */
  const isNotInTeam = (email) => isInNone(email, [config.usersAccessGroupId, config.adminsAccessGroupId]);
  /** The same for the Admins group alone. */
  const isNotAdmin = (email) => isInNone(email, [config.adminsAccessGroupId]);

  async function isInNone(email, groupIds) {
    const target = String(email || '').trim().toLowerCase();
    if (!target || config.demoMode || !teamReady() || config.adminEmails.includes(target)) return false;
    const groups = await Promise.all(groupIds.filter(Boolean).map(readGroup));
    if (!groups.every((g) => Array.isArray(g?.members) && !g.next && g.total_count === g.members.length)) return false;
    const users = await listAccountUsers();
    const emailOf = new Map(users.map((u) => [u.iamId, u.email]));
    const emails = groups.flatMap((g) => g.members).map((m) => emailOf.get(m.iam_id) || String(m.email || '').toLowerCase());
    return emails.every((e) => e && e !== target);
  }

  async function resolveRole(email) {
    const membership = await resolveMembership(email);
    return membership === 'admin' ? 'admin' : 'user';
  }

  async function addMember({ iamId, email, name, role = 'user' }) {
    const cleanRole = role === 'admin' ? 'admin' : 'user';
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanId = String(iamId || '').trim();
    if (!cleanId && !cleanEmail) throw httpError(400, 'iamId or email is required.');
    if (!cleanId && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw httpError(400, 'Please enter a valid email address.');
    }

    const targetGroups =
      cleanRole === 'admin' && config.adminsAccessGroupId
        ? [config.usersAccessGroupId, config.adminsAccessGroupId].filter(Boolean)
        : [config.usersAccessGroupId].filter(Boolean);

    if (!config.demoMode && !teamReady()) {
      throw iamUnavailableError('access groups');
    }
    if (config.demoMode) {
      const existing = demoMembers.find((m) => (cleanId && m.iamId === cleanId) || (cleanEmail && m.email === cleanEmail));
      if (existing) {
        existing.role = cleanRole;
        return { ...existing, invited: false };
      }
      const acct = DEMO_ACCOUNT_USERS.find((u) => (cleanId && u.iamId === cleanId) || (cleanEmail && u.email === cleanEmail));
      const invited = !acct;
      if (invited && !invitesEnabled) throw refuseInvite(cleanEmail);
      const added = {
        iamId: acct?.iamId || cleanId || `IBMid-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
        email: acct?.email || cleanEmail || `${cleanId}@workplane.example`,
        name: acct?.name || name || cleanEmail.split('@')[0] || 'New Member',
        role: cleanRole,
        status: invited ? 'PENDING' : 'ACTIVE'
      };
      demoMembers.push(added);
      return { ...added, invited };
    }

    let resolvedId = cleanId;
    let foundAccountUser = null;
    if (!resolvedId && cleanEmail) {
      const users = await listAccountUsers();
      foundAccountUser = users.find((u) => u.email === cleanEmail);
      resolvedId = foundAccountUser?.iamId || '';
    }

    if (!resolvedId) {
      if (!invitesEnabled) throw refuseInvite(cleanEmail);
      if (!config.accountId) {
        throw httpError(400, `No IBM Cloud account ID configured to invite ${cleanEmail}.`);
      }
      const inviteRes = await iamFetch(
        `${config.userManagementApiUrl}/v2/accounts/${encodeURIComponent(config.accountId)}/users`,
        {
          method: 'POST',
          body: JSON.stringify({
            users: [{ email: cleanEmail, account_role: 'Member' }],
            access_groups: targetGroups
          })
        }
      );
      if (!inviteRes.ok) {
        const detail = await inviteRes.text().catch(() => '');
        const status = inviteRes.status >= 400 && inviteRes.status < 500 ? inviteRes.status : 502;
        throw upstreamError('IBM Cloud User Management', inviteRes, {
          bodyText: detail,
          statusCode: status,
          message: `Could not invite ${cleanEmail} via IBM Cloud User Management (${inviteRes.status})${plainText(detail, 140) ? `: ${plainText(detail, 140)}` : ''}`
        });
      }
      const inviteData = await inviteRes.json().catch(() => ({}));
      const invitedId = Array.isArray(inviteData?.resources) && inviteData.resources[0]?.id ? String(inviteData.resources[0].id) : '';
      return {
        iamId: invitedId || cleanEmail,
        email: cleanEmail,
        name: name || cleanEmail.split('@')[0] || cleanEmail,
        role: cleanRole,
        status: 'PENDING',
        invited: true
      };
    }

    const putUsers = await iamFetch(
      `${config.iamGroupsApiUrl}/v2/groups/${encodeURIComponent(config.usersAccessGroupId)}/members`,
      { method: 'PUT', body: JSON.stringify({ members: [{ iam_id: resolvedId, type: 'user' }] }) }
    );
    if (!putUsers.ok) throw upstreamError('IAM Access Groups', putUsers, { bodyText: await putUsers.text().catch(() => ''), message: `Could not add member to Users group (${putUsers.status}).` });

    if (cleanRole === 'admin' && config.adminsAccessGroupId) {
      const putAdmins = await iamFetch(
        `${config.iamGroupsApiUrl}/v2/groups/${encodeURIComponent(config.adminsAccessGroupId)}/members`,
        { method: 'PUT', body: JSON.stringify({ members: [{ iam_id: resolvedId, type: 'user' }] }) }
      );
      if (!putAdmins.ok) throw upstreamError('IAM Access Groups', putAdmins, { bodyText: await putAdmins.text().catch(() => ''), message: `Could not add member to Admins group (${putAdmins.status}).` });
    }

    return {
      iamId: resolvedId,
      email: cleanEmail || foundAccountUser?.email || '',
      name: name || foundAccountUser?.name || cleanEmail || resolvedId,
      role: cleanRole,
      status: foundAccountUser?.status || 'ACTIVE',
      invited: false
    };
  }

  async function setMemberRole(iamId, role) {
    const cleanId = String(iamId || '').trim();
    const targetRole = role === 'admin' ? 'admin' : 'user';
    if (!cleanId) throw httpError(400, 'iamId is required.');

    if (!config.demoMode && !(teamReady() && config.adminsAccessGroupId)) {
      throw iamUnavailableError('access groups');
    }
    if (config.demoMode) {
      const member = demoMembers.find((m) => m.iamId === cleanId);
      if (!member) throw httpError(404, `Member not found: ${cleanId}`);
      member.role = targetRole;
      return member;
    }

    if (targetRole === 'admin') {
      const res = await iamFetch(
        `${config.iamGroupsApiUrl}/v2/groups/${encodeURIComponent(config.adminsAccessGroupId)}/members`,
        { method: 'PUT', body: JSON.stringify({ members: [{ iam_id: cleanId, type: 'user' }] }) }
      );
      if (!res.ok) throw upstreamError('IAM Access Groups', res, { bodyText: await res.text().catch(() => ''), message: `Failed to promote member (${res.status}).` });
    } else {
      const res = await iamFetch(
        `${config.iamGroupsApiUrl}/v2/groups/${encodeURIComponent(config.adminsAccessGroupId)}/members/${encodeURIComponent(cleanId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok && res.status !== 404) throw upstreamError('IAM Access Groups', res, { bodyText: await res.text().catch(() => ''), message: `Failed to demote member (${res.status}).` });
    }
    return { iamId: cleanId, role: targetRole };
  }

  async function removeMember(iamId) {
    const cleanId = String(iamId || '').trim();
    if (!cleanId) throw httpError(400, 'iamId is required.');

    if (!config.demoMode && !teamReady()) {
      throw iamUnavailableError('access groups');
    }
    if (config.demoMode) {
      const idx = demoMembers.findIndex((m) => m.iamId === cleanId);
      if (idx === -1) throw httpError(404, `Member not found: ${cleanId}`);
      demoMembers.splice(idx, 1);
      return { ok: true, iamId: cleanId };
    }

    for (const gid of [config.adminsAccessGroupId, config.usersAccessGroupId].filter(Boolean)) {
      const res = await iamFetch(
        `${config.iamGroupsApiUrl}/v2/groups/${encodeURIComponent(gid)}/members/${encodeURIComponent(cleanId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok && res.status !== 404) {
        throw upstreamError('IAM Access Groups', res, { bodyText: await res.text().catch(() => ''), message: `Failed removing member from group (${res.status}).` });
      }
    }
    return { ok: true, iamId: cleanId };
  }

  return {
    invitesEnabled,
    listTeam,
    listAccountUsers,
    resolveMembership,
    resolveMember,
    isNotInTeam,
    isNotAdmin,
    iamIdFor,
    resolveRole,
    addMember,
    setMemberRole,
    removeMember
  };
}
