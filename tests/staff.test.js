'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createApp } = require('../app');
const { createStaffAccess } = require('../lib/staff-access');
const { buildFixture } = require('./helpers/auth-fixture');
async function fixture(t, publicAccounts = false, environment = 'preview') {
  const members = new Map(), preferences = new Map(), profiles = new Map(), origin = 'http://localhost:4000';
  const store = {
    async adminLimit() { return { allowed: true }; },
    async getProfessionalProfile(id) { return profiles.get(id) || {}; },
    async setProfessionalProfile(id, patch) { profiles.set(id, { ...profiles.get(id), ...patch }); },
    async getTrainingInterest(id) { return preferences.get(id) ?? false; },
    async setTrainingInterest(id, value) { preferences.set(id, value); },
    async getStaff(email) { return members.get(email) || null; },
    async listStaff() { return { members: [...members.values()], next: null }; },
    async inviteStaff(email, roles, actor, relationship = 'employee') { if (members.has(email)) return null; const m = { email, roles, relationship, status: 'invited', version: 0, createdAt: new Date(), invitationExpiresAt: new Date(Date.now() + 86400000) }; members.set(email, m); return m; },
    async activateStaff(email) { const m = members.get(email); if (!m || m.status === 'suspended' || new Date(m.invitationExpiresAt) <= new Date()) return null; if (m.status === 'invited') { m.status = 'active'; m.version++; } return m; },
    async updateStaff(email, roles, status, version, actor, relationship = 'employee') { const m = members.get(email); if (!m || m.version !== version) return null; Object.assign(m, { roles, relationship, status, version: version + 1, sessionValidAfter: new Date() }); return m; }
  };
  const config = { origin, secret: randomBytes(32).toString('hex'), emails: new Set(['admin@example.com']), prefix: 'staff_test_' };
  const access = createStaffAccess(config, store, true); config.allowEmail = async email => await access.allowed(email) || (publicAccounts && !await access.member(email));
  const f = await buildFixture(config);
  const env = { ...(publicAccounts ? { VERCEL_ENV: environment, SWS_PUBLIC_ACCOUNTS_ENABLED: 'true', SWS_SCHEDULING_ENABLED: 'true' } : {}), SWS_ADMIN_ENABLED: 'true', SWS_STAFF_ENABLED: 'true', SWS_AUTH_ORIGIN: origin, SWS_AUTH_SECRET: config.secret, SWS_ADMIN_EMAILS: 'admin@example.com', SWS_PRODUCT_MANAGER_EMAILS: 'admin@example.com' };
  const app = createApp({ env, store, authRuntime: f.runtime, enablePhoneVerification: false });
  const listener = app.listen(0, '127.0.0.1'); await new Promise(r => listener.once('listening', r)); t.after(() => new Promise(r => listener.close(r)));
  const request = (path, cookie, method = 'GET', body, requestOrigin = origin) => fetch(`http://127.0.0.1:${listener.address().port}` + path, { method, redirect: 'manual', headers: { Cookie: cookie || '', ...(method === 'GET' ? {} : { Origin: requestOrigin, 'Content-Type': 'application/json' }) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  async function login(email, next, expected) {
    const count = f.sent.length;
    assert.equal((await request('/api/admin-auth/request-code', '', 'POST', { email })).status, 200);
    assert.equal(f.sent.length, count + 1);
    const r = await request('/api/admin-auth/verify-code', '', 'POST', { email, code: f.sent.at(-1).code, next }); assert.equal(r.status, 200);
    if (expected) assert.equal((await r.json()).next, expected);
    return r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  }
  return { ...f, request, login, members };
}
test('staff invitation requires admin; verified employee has workspace but no inquiry/team access; suspension applies to existing session', async t => {
  const s = await fixture(t), admin = await s.login('admin@example.com');
  assert.equal((await s.request('/api/admin/team')).status, 401);
  let r = await s.request('/api/admin/team', admin, 'POST', { email: 'Staff@example.com', relationship: 'employee', roles: ['developer'] }); assert.equal(r.status, 201);
  const cookie = await s.login('staff@example.com'); assert.equal(s.members.get('staff@example.com').status, 'active');
  assert.equal((await s.request('/workspace', cookie)).status, 200);
  assert.deepEqual((await (await s.request('/api/workspace/me', cookie)).json()).roles, ['developer']);
  for (const path of ['/api/admin/team', '/admin/team', '/api/admin/inquiries']) assert.equal((await s.request(path, cookie)).status, 403);
  assert.equal((await s.request('/api/admin/team', cookie, 'POST', { email: 'evil@example.com', relationship: 'employee', roles: ['developer', 'admin'] })).status, 403);
  r = await s.request('/api/admin/team/staff%40example.com', admin, 'PATCH', { relationship: 'employee', roles: ['developer'], status: 'suspended', version: 1 }); assert.equal(r.status, 200);
  assert.equal((await s.request('/api/workspace/me', cookie)).status, 403);
  assert.equal((await s.request('/api/workspace/jira/tasks', cookie)).status, 403);
  const before = s.sent.length; await s.request('/api/admin-auth/request-code', '', 'POST', { email: 'staff@example.com' }); assert.equal(s.sent.length, before);
  await s.request('/api/admin/team/staff%40example.com', admin, 'PATCH', { relationship: 'employee', roles: ['developer'], status: 'active', version: 2 });
  assert.equal((await s.request('/api/workspace/me', cookie)).status, 403);
  assert.equal((await s.request('/api/workspace/jira/tasks', cookie)).status, 403);
  assert.equal((await s.request('/api/workspace/me', await s.login('staff@example.com'))).status, 200);
});
test('product-manager has work permission, cannot manage access or customer inquiries; stale writes and bootstrap changes are rejected', async t => {
  const s = await fixture(t), admin = await s.login('admin@example.com');
  await s.request('/api/admin/team', admin, 'POST', { email: 'pm@example.com', relationship: 'employee', roles: ['developer', 'product-manager'] });
  const pm = await s.login('pm@example.com');
  const me = await (await s.request('/api/workspace/me', pm)).json(); assert.ok(me.permissions.includes('work:manage')); assert.ok(!me.permissions.includes('inquiries:manage'));
  assert.equal((await s.request('/admin/team', pm)).status, 403);
  assert.equal((await s.request('/api/admin/team/pm%40example.com', admin, 'PATCH', { relationship: 'employee', roles: ['developer'], status: 'active', version: 0 })).status, 409);
  assert.equal((await s.request('/api/admin/team/admin%40example.com', admin, 'PATCH', { relationship: 'employee', roles: ['developer'], status: 'suspended', version: 0 })).status, 409);
  for (const roles of [['owner'], ['employee'], ['developer', 'developer']]) assert.equal((await s.request('/api/admin/team', admin, 'POST', { email: 'bad@example.com', relationship: 'employee', roles })).status, 400);
  assert.equal((await s.request('/api/admin/team', admin, 'POST', { email: 'bad@example.com', relationship: 'employee', roles: ['developer'], permissions: ['team:manage'] })).status, 400);
  assert.equal((await s.request('/api/admin/team', admin, 'POST', { email: 'bad@example.com', relationship: 'employee', roles: ['developer'] }, 'https://evil.example')).status, 403);
  const configured = await (await s.request('/api/workspace/me', admin)).json(); assert.ok(configured.roles.includes('product-manager'));
});
test('expired and revoked invitations cannot request or redeem codes', async t => {
  const s = await fixture(t), admin = await s.login('admin@example.com');
  await s.request('/api/admin/team', admin, 'POST', { email: 'late@example.com', relationship: 'employee', roles: ['developer'] });
  await s.request('/api/admin-auth/request-code', '', 'POST', { email: 'late@example.com' }); const code = s.sent.at(-1).code;
  s.members.get('late@example.com').invitationExpiresAt = new Date(0);
  assert.equal((await s.request('/api/admin-auth/verify-code', '', 'POST', { email: 'late@example.com', code })).status, 400);
  const before = s.sent.length; await s.request('/api/admin-auth/request-code', '', 'POST', { email: 'late@example.com' }); assert.equal(s.sent.length, before);
});

test('contractor Developer can sign in but cannot assign roles or access inquiries; relationship grants no permissions', async t => {
  const s = await fixture(t), admin = await s.login('admin@example.com');
  const invitation = await s.request('/api/admin/team', admin, 'POST', { email: 'contractor@example.com', relationship: 'contractor', roles: ['developer'] });
  assert.equal(invitation.status, 201); assert.equal((await invitation.json()).member.relationship, 'contractor');
  const cookie = await s.login('contractor@example.com');
  const me = await (await s.request('/api/workspace/me', cookie)).json();
  assert.equal(me.relationship, 'contractor'); assert.deepEqual(me.roles, ['developer']); assert.deepEqual(me.permissions, ['workspace:read', 'work:read']);
  for (const path of ['/api/admin/team', '/api/admin/inquiries']) assert.equal((await s.request(path, cookie)).status, 403);
  for (const relationship of ['admin', '', undefined]) assert.equal((await s.request('/api/admin/team', admin, 'POST', { email: 'bad@example.com', relationship, roles: ['developer'] })).status, 400);
  const base = await s.request('/api/admin/team', admin, 'POST', { email: 'base@example.com', relationship: 'contractor', roles: [] }); assert.equal(base.status, 201);
  assert.deepEqual((await (await s.request('/api/workspace/me', await s.login('base@example.com'))).json()).permissions, ['workspace:read', 'work:read']);
});
test('legacy Employee role retains workspace access without inventing a Developer role or changing stored data', async () => {
  const record = { email: 'legacy@example.com', status: 'active', roles: ['employee', 'product-manager'] };
  const access = createStaffAccess({ emails: new Set() }, { getStaff: async () => record }, true);
  const member = await access.current(record.email);
  assert.equal(member.relationship, 'employee'); assert.deepEqual(member.roles, ['product-manager']); assert.ok(member.permissions.includes('workspace:read')); assert.deepEqual(record.roles, ['employee', 'product-manager']);
});

for (const environment of ['preview', 'production']) {
test(environment + ' accounts share OTP and profile without inheriting staff grants or another profile', async t => {
  const s = await fixture(t, true, environment);
  const signedOut = await s.request('/workspace/profile');
  assert.equal(signedOut.headers.get('location'), '/login?next=%2Fworkspace%2Fprofile');
  assert.equal((await s.request('/api/workspace/profile')).status, 401);
  const first = await s.login('one@example.com', '/workspace/profile', '/workspace/profile');
  const second = await s.login('two@example.com', '//not-sws.example', '/workspace');
  const page = await (await s.request('/workspace/profile', first)).text();
  assert.match(page, /My Profile/);
  assert.doesNotMatch(page, /Software Training|Express Interest|trainingInterest|jira-work/i);
  const dashboard = await (await s.request('/workspace', first)).text();
  assert.match(dashboard, /Professional summary/);
  assert.doesNotMatch(dashboard, /trainingInterest|jira-work|workspace\/scheduling|admin\/team|workspace\/events/);
  assert.deepEqual((await (await s.request('/api/workspace/me', first)).json()).permissions, ['workspace:read']);
  for (const path of ['/api/admin/team', '/api/workspace/jira/tasks', '/workspace/scheduling', '/workspace/events']) {
    assert.equal((await s.request(path, first)).status, 403);
  }
  assert.equal((await s.request('/api/workspace/profile', first, 'PATCH', { trainingInterest: true, userId: 'two' })).status, 400);
  assert.equal((await s.request('/api/workspace/profile', first, 'PATCH', { trainingInterest: true })).status, 200);
  assert.equal((await (await s.request('/api/workspace/profile', second)).json()).trainingInterest, false);
  assert.equal((await (await s.request('/api/workspace/profile', await s.login('one@example.com'))).json()).trainingInterest, true);
  assert.equal(s.members.size, 0);
  const admin = await s.login('admin@example.com');
  await s.request('/api/admin/team', admin, 'POST', { email: 'one@example.com', relationship: 'employee', roles: ['developer'] });
  const staff = await s.login('one@example.com');
  assert.ok((await (await s.request('/api/workspace/me', staff)).json()).permissions.includes('work:read'));
  assert.equal((await s.request('/api/workspace/me', first)).status, 403);
  await s.request('/api/admin/team/one%40example.com', admin, 'PATCH', { relationship: 'employee', roles: ['developer'], status: 'suspended', version: 1 });
  assert.equal((await s.request('/api/workspace/profile', staff)).status, 403);
  assert.equal((await s.request('/api/workspace/professional-profile', staff)).status, 403);
  assert.equal((await s.request('/api/workspace/professional-profile', staff, 'PATCH', { skills: 'JS' })).status, 403);
  assert.equal((await s.request('/workspace/profile', staff)).status, 403);
  const before = s.sent.length;
  await s.request('/api/admin-auth/request-code', '', 'POST', { email: 'one@example.com' });
  assert.equal(s.sent.length, before);
});

test(environment + ' profile patches persist across OTP sessions, isolate accounts and preserve legacy preferences', async t => {
  const s = await fixture(t, true, environment);
  const url = '/api/workspace/professional-profile';
  const read = async cookie => (await s.request(url, cookie)).json();
  assert.equal((await s.request(url)).status, 401);
  const first = await s.login('first@example.com'), second = await s.login('second@example.com');
  await s.request('/api/workspace/profile', first, 'PATCH', { trainingInterest: true });
  const patch = async body => s.request(url, first, 'PATCH', body);
  assert.deepEqual(await (await patch({ occupation: '  Engineer ', education: 'BSc' })).json(),
    { occupation: 'Engineer', education: 'BSc' });
  const goals = '界'.repeat(2000);
  assert.equal((await patch({ careerGoals: goals })).status, 200);
  assert.equal((await patch({ timezone: 'Europe/London', autoScheduling: false })).status, 200);
  assert.equal((await patch({ education: '' })).status, 200);
  const fresh = await s.login('first@example.com');
  assert.deepEqual(await read(fresh), { occupation: 'Engineer', education: '', careerGoals: goals,
    timezone: 'Europe/London', autoScheduling: false });
  assert.equal((await (await s.request('/api/workspace/profile', fresh)).json()).trainingInterest, true);
  assert.deepEqual(await read(second), {});
  assert.equal((await s.request(url, second, 'PATCH', { skills: 'Go' })).status, 200);
  assert.deepEqual(await read(second), { skills: 'Go' });
  assert.equal((await read(fresh)).skills, undefined);
});

test(environment + ' invalid profile writes cannot alter saved fields, grant staff access or select an owner', async t => {
  const s = await fixture(t, true, environment), cookie = await s.login('owner@example.com');
  const url = '/api/workspace/professional-profile';
  for (const body of [{}, [], { roles: ['admin'] }, { userId: 'another', skills: 'JS' },
    { 'skills.level': 'beginner' }, { skills: ['JS'] }, { skills: null }, { skills: 'x'.repeat(301) },
    { occupation: 'Writer', careerGoals: 'x'.repeat(2001) }, { autoScheduling: 'true' },
    { timezone: 'Mars' }, { portfolio: 'javascript:alert(1)' }, { trainingInterest: true }]) {
    assert.equal((await s.request(url, cookie, 'PATCH', body)).status, 400);
  }
  assert.equal((await s.request(url, cookie, 'PATCH', { skills: 'SQL' }, 'https://other.example')).status, 403);
  assert.deepEqual(await (await s.request(url, cookie)).json(), {});
  assert.equal(s.members.size, 0);
});

test(environment + ' honors existing invitations and blocks expired invitations without public fallback', async t => {
  const s = await fixture(t, true, environment), admin = await s.login('admin@example.com');
  for (const email of ['invite@example.com', 'expired@example.com']) {
    const response = await s.request('/api/admin/team', admin, 'POST',
      { email, roles: ['developer'], relationship: 'contractor' });
    assert.equal(response.status, 201);
  }
  s.members.get('expired@example.com').invitationExpiresAt = new Date(0);
  const before = s.sent.length;
  await s.request('/api/admin-auth/request-code', '', 'POST', { email: 'expired@example.com' });
  assert.equal(s.sent.length, before);
  const cookie = await s.login('invite@example.com');
  assert.equal(s.members.get('invite@example.com').status, 'active');
  assert.match(await (await s.request('/workspace', cookie)).text(), /jira-work/);
  assert.doesNotMatch(await (await s.request('/workspace/profile', cookie)).text(), /jira-work/);
  assert.equal((await s.request('/api/workspace/professional-profile', cookie, 'PATCH', { occupation: 'Admin' })).status, 200);
  assert.deepEqual((await (await s.request('/api/workspace/me', cookie)).json()).roles, ['developer']);
  assert.equal((await s.request('/admin/team', cookie)).status, 403);
});
}
