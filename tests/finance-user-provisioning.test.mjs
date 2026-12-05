import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const financeRoles = ['Finance Manager', 'Accountant', 'CFO'];
const request = body => ({ json: async () => body });
const input = { fullName: 'Finance employee', username: 'finance.employee', password: 'fixture-password-only' };

function fixture({ actor = 'Admin', ready = true, branchReady = true } = {}) {
 const calls = [];
 const modules = typeScriptModules({
  'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status ?? 200 }) } },
  '@/lib/auth/adminServer': { requireRole: async allowed => allowed.includes(actor)
   ? { ok: true, role: actor, user: { id: 'actor' }, profile: { branch: 'Karkh' } }
   : { ok: false, status: 403, error: 'Denied' } },
  '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
  '@/lib/supabase/admin': { createAdminClient: () => ({
   from() { return {
    select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null, error: null }),
    upsert: async profile => { calls.push({ profile }); return { error: null }; },
   }; },
   async rpc(name, args) {
    calls.push({ name, args });
    return { data: name === 'finance_workflow_ready' ? ready : name === 'accountant_branch_access_ready' ? branchReady : { id, role: args.p_role, branch: args.p_branch }, error: null };
   },
   auth: { admin: { createUser: async attributes => { calls.push({ attributes }); return { data: { user: { id } }, error: null }; } } },
  }) },
 });
 return { calls, route: modules('app/api/admin/users/route') };
}

for (const role of ['Finance Manager', 'CFO', 'Finance / Accountant']) {
 test(`Admin can create ${role} with central Finance access and no office requirement`, async () => {
  const x = fixture();
  const result = await x.route.POST(request({ ...input, role }));
  assert.equal(result.status, 201);
  assert.equal(result.body.user.role, role);
  assert.equal(result.body.user.branch, null);
  assert.deepEqual(x.calls[0], { name: 'finance_workflow_ready', args: {} });
  assert.equal(x.calls[1].attributes.user_metadata.role, role);
  assert.equal(x.calls[1].attributes.user_metadata.branch, null);
  assert.equal(x.calls[2].profile.role, role);
  assert.equal(x.calls[2].profile.branch, null);
  assert.doesNotMatch(JSON.stringify(result), /fixture-password/);
 });

 test(`Admin can assign ${role} atomically and clear a former branch`, async () => {
  const x = fixture();
  const result = await x.route.PATCH(request({ id, action: 'update-profile', fullName: input.fullName, username: input.username,
   role, isActive: true, updatedAt: '2026-12-03T10:00:00Z', branch: 'Karkh' }));
  assert.equal(result.status, 200);
  assert.equal(x.calls[1].name, 'update_employee_profile_with_branch');
  assert.equal(x.calls[1].args.p_role, role);
  assert.equal(x.calls[1].args.p_branch, null);
 });

}

for (const role of [...financeRoles, 'Finance / Accountant']) {
 test(`HR cannot create or assign the ${role} role`, async () => {
  const x = fixture({ actor: 'HR' });
  assert.equal((await x.route.POST(request({ ...input, role }))).status, 403);
  assert.equal((await x.route.PATCH(request({ id, action: 'update-profile', fullName: input.fullName, username: input.username,
   role, isActive: true, updatedAt: '2026-12-03T10:00:00Z' }))).status, 403);
  assert.deepEqual(x.calls, []);
 });
}

for (const branch of ['Rasafa', 'Karkh', 'Najaf']) {
 test(`Admin creates an Accountant assigned to ${branch}`, async () => {
  const x = fixture();
  const result = await x.route.POST(request({ ...input, role: 'Accountant', branch }));
  assert.equal(result.status, 201);
  assert.deepEqual(result.body.user, { id, username: input.username, full_name: input.fullName, role: 'Accountant', branch });
  assert.deepEqual(x.calls.slice(0, 2), [{ name: 'finance_workflow_ready', args: {} }, { name: 'accountant_branch_access_ready', args: {} }]);
  assert.equal(x.calls[2].attributes.user_metadata.branch, branch);
  assert.equal(x.calls[3].profile.branch, branch);
  assert.doesNotMatch(JSON.stringify(result), /fixture-password/);
 });

 test(`Admin saves an Accountant's ${branch} assignment atomically`, async () => {
  const x = fixture();
  const result = await x.route.PATCH(request({ id, action: 'update-profile', fullName: input.fullName, username: input.username,
   role: 'Accountant', isActive: true, updatedAt: '2026-12-03T10:00:00Z', branch }));
  assert.equal(result.status, 200);
  assert.equal(x.calls[2].name, 'update_employee_profile_with_branch');
  assert.equal(x.calls[2].args.p_role, 'Accountant');
  assert.equal(x.calls[2].args.p_branch, branch);
 });
}

for (const branch of [undefined, null, '', 'Governorates', 'rasafa', 'All branches']) {
 test(`An Accountant requires a valid branch (${String(branch)}) before any write`, async () => {
  const x = fixture();
  assert.equal((await x.route.POST(request({ ...input, role: 'Accountant', branch }))).status, 400);
  assert.equal((await x.route.PATCH(request({ id, action: 'update-profile', fullName: input.fullName, username: input.username,
   role: 'Accountant', isActive: true, updatedAt: '2026-12-03T10:00:00Z', branch }))).status, 400);
  assert.deepEqual(x.calls, []);
 });
}

test('Accountant provisioning requires the branch security migration', async () => {
 const x = fixture({ branchReady: false });
 assert.equal((await x.route.POST(request({ ...input, role: 'Accountant', branch: 'Rasafa' }))).status, 503);
 assert.equal((await x.route.PATCH(request({ id, action: 'update-profile', fullName: input.fullName, username: input.username,
  role: 'Accountant', isActive: true, updatedAt: '2026-12-03T10:00:00Z', branch: 'Rasafa' }))).status, 503);
 assert.ok(x.calls.every(call => ['finance_workflow_ready', 'accountant_branch_access_ready'].includes(call.name)));
});

test('Finance roles cannot be provisioned until the complete database workflow is ready', async () => {
 const x = fixture({ ready: false });
 assert.equal((await x.route.POST(request({ ...input, role: 'CFO' }))).status, 503);
 assert.deepEqual(x.calls, [{ name: 'finance_workflow_ready', args: {} }]);
});

function employeeForm(actor, selectedRole = '') {
 const modules = typeScriptModules({
  react: { ...React, useState(initial) { const state = React.useState(initial); return initial === '' && selectedRole ? [selectedRole, () => {}] : state; } },
  'react/jsx-runtime': jsx,
  '@/components/i18n/I18nProvider': { useI18n: () => ({ term: value => value }) },
  '@/components/auth/useCurrentRole': { useCurrentRole: () => ({ role: actor, userId: 'actor' }) },
  './ui': { Workspace: ({ children }) => children, Notice: () => null,
   useResource: () => ({ data: { users: [] }, error: '', loading: false }) },
 });
 return renderToStaticMarkup(React.createElement(modules('components/workflow/EmployeeWorkspace').EmployeeWorkspace));
}

test('Admin employee form offers all three new roles while HR cannot select them', () => {
 const admin = employeeForm('Admin'), hr = employeeForm('HR');
 for (const role of financeRoles) {
  assert.ok(admin.includes(`<option value="${role}">`), role);
  assert.ok(!hr.includes(`<option value="${role}">`), role);
 }
});

for (const role of financeRoles.filter(role => role !== 'Accountant')) test(`Selecting ${role} explains Finance-only access instead of requiring a project branch`, () => {
 const markup = employeeForm('Admin', role);
 assert.match(markup, /Finance page only/);
 assert.doesNotMatch(markup, /<select name="branch"/);
});

test('Selecting Accountant requires a branch and explains branch contract access', () => {
 const markup = employeeForm('Admin', 'Accountant');
 assert.match(markup, /<select name="branch"[^>]*required=""/);
 assert.match(markup, /Accountants can see contracts from their assigned branch only/);
 for (const branch of ['Karkh', 'Rasafa', 'Najaf']) assert.match(markup, new RegExp(`<option value="${branch}">`));
});
