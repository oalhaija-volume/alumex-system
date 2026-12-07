import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const roles = load('lib/auth/roles');
const permissions = load('lib/auth/permissions');
const scope = load('lib/systemScope');
const offlinePolicy = load('lib/offline/policy');
const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function authorization(role, active = true) {
 const profile = { role, is_active: active, status: active ? 'Active' : 'Inactive', branch: null, full_name: 'Finance employee' };
 const client = {
  auth: { getUser: async () => ({ data: { user: { id: userId, email: 'finance@example.invalid' } }, error: null }) },
  from(table) {
   assert.equal(table, 'profiles');
   return { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: profile, error: null }), single: async () => ({ data: profile, error: null }) };
  },
 };
 const modules = typeScriptModules({
  'next/headers': { headers: async () => new Headers() },
  'next/server': { NextResponse: {
   next: () => ({ kind: 'next', headers: new Headers() }),
   redirect: url => ({ kind: 'redirect', location: url.href, headers: new Headers() }),
  } },
  '@/lib/offline/device': { supportsOfflineWorkspace: () => true },
  '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => false, hasSupabaseConfig: () => true },
  '@/lib/supabase/server': { createClient: async () => client },
  '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('Finance permission checks must not read business data.'); } },
  '@/lib/supabase/proxy': { createProxyClient: () => ({ supabase: client, response: { kind: 'next', headers: new Headers() } }) },
 });
 return { auth: modules('lib/auth/adminServer'), proxy: modules('proxy').proxy };
}

for (const role of roles.financeRoles) {
 test(`${role} lands on Finance and cannot enable other pages through overrides`, () => {
  assert.equal(roles.normalizeAppRole(role), role);
  assert.equal(permissions.defaultRouteForRole(role), '/finance');
  assert.equal(permissions.canAccessFinance(role), true);
  assert.equal(roles.canViewFinanceValues(role), true);
  assert.equal(roles.canViewSalesPrices(role), false);
  assert.equal(offlinePolicy.canUseOfflineWorkspace(role), false);
  for (const path of [...scope.activeNavigationHrefs, '/', '/downloads/windows', '/projects/11111111-1111-4111-8111-111111111111']) {
   assert.equal(permissions.canAccessRoute(path, role), (path === '/finance' || role === 'CFO' && ['/exceptions', '/contract-sales'].includes(path)), path);
   assert.equal(permissions.canAccessRouteWithOverrides(path, role, [{ route_path: path, can_access: true }]), (path === '/finance' || role === 'CFO' && ['/exceptions', '/contract-sales'].includes(path)), path);
  }
 });

 test(`${role} is denied by broad API guards unless Finance explicitly opts in`, async () => {
  const { auth } = authorization(role);
  assert.equal((await auth.requireRole(roles.appRoles)).status, 403);
  assert.equal((await auth.requireRole(roles.financeAccessRoles)).status, 403);
  assert.equal((await auth.requireRole(roles.financeAccessRoles, { allowFinance: true })).role, role);
  assert.equal((await auth.requireRole(['Admin'], { allowFinance: true })).status, 403);
  assert.equal((await authorization(role, false).auth.requireRole(roles.financeAccessRoles, { allowFinance: true })).status, 403);
 });

 test(`${role} cannot open sales, administration, Operations or public workspaces`, async () => {
  const { proxy } = authorization(role);
  for (const path of ['/dashboard', '/intake', '/operations', '/hr', '/catalog', '/signed-contracts', '/contract-sales', '/exceptions', '/offline', '/skylight']) {
   const url = new URL(path, 'http://localhost:3003');
   const result = await proxy({ url: url.href, nextUrl: url, headers: new Headers(), cookies: { getAll: () => [] } });
   if (role === 'CFO' && ['/exceptions', '/contract-sales'].includes(path)) assert.equal(result.kind, 'next', path);
   else {
    assert.equal(result.kind, 'redirect', path);
    assert.equal(result.location, 'http://localhost:3003/finance', path);
   }
  }
  const url = new URL('/finance', 'http://localhost:3003');
  assert.equal((await proxy({ url: url.href, nextUrl: url, headers: new Headers() })).kind, 'next');
 });
}

for (const role of roles.financeRoles) test(`${role} can sign out online despite stale sales-device connection state`, async () => {
 const calls = [];
 const modules = typeScriptModules({
  react: { useState: () => [false, () => {}] },
  'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
  '@/components/i18n/I18nProvider': { useI18n: () => ({ t: value => value, term: value => value }) },
  '@/lib/offline/client': {
   isFieldOnline: () => false,
   pendingFieldChanges: async () => { throw new Error('Finance must not depend on sales-device drafts.'); },
   syncFieldChanges: async () => { calls.push('recovery'); },
  },
  '@/lib/offline/store': { readFieldState: async () => null, setFieldUser: value => calls.push(value) },
  '@/lib/offline/quotations': { syncOfflineQuotations: async () => {} },
 });
 const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
 Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
 try {
  const form = modules('components/offline/FieldLogoutButton').FieldLogoutButton({ role, className: '' });
  await form.props.onSubmit({ preventDefault() {}, currentTarget: { submit: () => calls.push('submitted') } });
  assert.deepEqual(calls, ['recovery', null, 'submitted']);
 } finally {
  if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
  else Reflect.deleteProperty(globalThis, 'navigator');
 }
});

test('Finance page is restricted to Admin and Finance department roles', () => {
 for (const role of [...roles.appRoles, null]) {
  assert.equal(permissions.canAccessRoute('/finance', role), role === 'Admin' || roles.isFinanceRole(role), String(role));
 }
 assert.equal(roles.normalizeAppRole('Finance'), 'Finance / Accountant');
 assert.equal(scope.isActiveSystemRoute('/finance'), true);
});
