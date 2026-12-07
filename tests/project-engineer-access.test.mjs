import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const plain = typeScriptModules();
const permissions = plain('lib/auth/permissions');
const { hasGlobalProjectAccess } = plain('lib/auth/projectBranchAccess');
const id = '11111111-1111-4111-8111-111111111111';

function employees({ role = 'Admin', actorBranch = 'Karkh', ready = true } = {}) {
  const calls = [];
  const load = typeScriptModules({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/auth/adminServer': { requireRole: async allowed => allowed.includes(role)
      ? { ok: true, role, user: { id: 'admin-actor' }, profile: { branch: actorBranch } }
      : { ok: false, status: 403, error: 'Denied' } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      from(table) {
        if (table === 'skylight_engineer_routing') return {
          select() { return this; }, limit: async () => ({ data: [], error: ready ? null : { code: 'PGRST205' } }),
        };
        assert.equal(table, 'profiles');
        return { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null, error: null }),
          upsert: async profile => { calls.push({ profile }); return { error: null }; } };
      },
      rpc: async (name, args) => { calls.push({ name, args }); return { data: { id, role: args.p_role }, error: null }; },
      auth: { admin: { createUser: async attributes => { calls.push({ attributes }); return { data: { user: { id } }, error: null }; } } },
    }) },
  });
  return { calls, route: load('app/api/admin/users/route') };
}
const request = body => ({ json: async () => body });
const newEmployee = { fullName: 'Engineer Test', username: 'engineer.test', role: 'Project Engineer', password: 'test-password-only' };

test('Admin can create a central Project Engineer without granting global project access', async () => {
  const { route, calls } = employees();
  const result = await route.POST(request({ ...newEmployee, branch: null }));
  assert.equal(result.status, 201);
  assert.equal(result.body.user.role, 'Project Engineer');
  assert.equal(result.body.user.branch, null);
  assert.equal(calls[0].attributes.user_metadata.role, 'Project Engineer');
  assert.equal(calls[0].attributes.user_metadata.branch, null);
  assert.equal(calls[1].profile.branch, null);
  assert.equal(hasGlobalProjectAccess('Project Engineer'), false);
  assert.equal('password' in result.body.user, false);
});

test('engineer creation preserves HR branch boundaries and requires the installed dashboard schema', async () => {
  const hr = employees({ role: 'HR' });
  assert.equal((await hr.route.POST(request(newEmployee))).status, 201);
  assert.equal(hr.calls[1].profile.branch, 'Karkh');
  const crossBranch = employees({ role: 'HR' });
  assert.equal((await crossBranch.route.POST(request({ ...newEmployee, branch: 'Rasafa' }))).status, 403);
  assert.equal(crossBranch.calls.length, 0);
  const unassignedHr = employees({ role: 'HR', actorBranch: null });
  assert.equal((await unassignedHr.route.POST(request({ ...newEmployee, branch: null }))).status, 400);
  const unready = employees({ ready: false });
  assert.equal((await unready.route.POST(request({ ...newEmployee, branch: null }))).status, 503);
  assert.equal(unready.calls.length, 0);
});

test('central engineer profile edits retain optimistic concurrency and do not reset a password', async () => {
  const { route, calls } = employees();
  const expected = '2026-12-07T12:00:00.000Z';
  const result = await route.PATCH(request({ id, action: 'update-profile', fullName: 'Engineer Test', username: 'engineer.test',
    role: 'Project Engineer', branch: null, isActive: true, updatedAt: expected, password: 'ignored-test-password' }));
  assert.equal(result.status, 200);
  assert.deepEqual(calls, [{ name: 'update_employee_profile_with_branch', args: {
    p_actor: 'admin-actor', p_employee: id, p_expected_updated_at: expected, p_full_name: 'Engineer Test',
    p_username: 'engineer.test', p_role: 'Project Engineer', p_is_active: true, p_branch: null,
  } }]);
});

test('the engineering route is limited to engineers and existing project leadership', () => {
  const { isActiveSystemRoute } = plain('lib/systemScope');
  assert.equal(isActiveSystemRoute('/engineering'), true);
  for (const role of ['Admin', 'Sales Director', 'Company Owner', 'Project Engineer']) assert.equal(permissions.canAccessRoute('/engineering', role), true);
  for (const role of [null, 'Indoor Sales', 'Outdoor Sales', 'HR', 'Accountant', 'Finance Manager', 'Branch Manager']) {
    assert.equal(permissions.canAccessRoute('/engineering', role), false);
  }
  for (const route of ['/hr', '/finance', '/operations', '/mini-crm', '/catalog', `/quotation/${id}`]) {
    assert.equal(permissions.canAccessRoute(route, 'Project Engineer'), false);
  }
});

test('Project Engineer login lands on the dedicated skylight dashboard', async () => {
  const marker = value => function DashboardMarker() { return React.createElement('p', null, value); };
  const load = typeScriptModules({
    'react/jsx-runtime': jsx,
    'next/navigation': { redirect: value => { throw new Error(value); } },
    '@/lib/auth/adminServer': { requireRole: async () => ({ ok: true, role: 'Project Engineer', user: { email: 'engineer.test@auth.alumex.local' }, profile: { full_name: 'Engineer Test' } }) },
    '@/components/intake/RegistrationShell': { RegistrationShell: ({ children }) => children },
    '@/components/skylight/ProjectEngineerDashboard': { ProjectEngineerDashboard: marker('engineer-calculation-dashboard') },
    '@/components/workflow/OutdoorMobileWorkspace': { OutdoorMobileWorkspace: marker('outdoor-workspace') },
    '@/components/workflow/SalesDashboard': { SalesDashboard: marker('sales-dashboard') },
    '@/components/workflow/CompanyDashboard': { CompanyDashboard: marker('company-dashboard') },
    '@/lib/workflow/access': { salesRoles: ['Admin', 'Indoor Sales'] },
  });
  const markup = renderToStaticMarkup(await load('app/dashboard/page').default());
  assert.match(markup, /engineer-calculation-dashboard/);
  assert.doesNotMatch(markup, /company-dashboard|sales-dashboard|outdoor-workspace/);
});

test('engineers cannot use the generic company dashboard API to read unassigned branch projects', async () => {
  const load = typeScriptModules({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/auth/adminServer': { requireRole: async () => ({ ok: true, role: 'Project Engineer', user: { id }, profile: { branch: 'Rasafa' } }) },
    '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('Generic project data must not be read.'); } },
  });
  assert.equal((await load('app/api/dashboard/route').GET()).status, 403);
});
