import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

function load(path, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', code)(name => {if(name==='@/lib/auth/roles' && !(name in dependencies))return load('../src/lib/auth/roles.ts');
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}

const { appRoles } = load('../src/lib/auth/roles.ts');
const reportRoles = ['Admin', 'Company Owner', 'Sales Director'];
const permissions = load('../src/lib/auth/permissions.ts');
const scope = load('../src/lib/systemScope.ts');
const { navItems } = load('../src/data/ui.ts');

test('contract sales is discoverable in both active navigation registries', () => {
  assert.equal(scope.isActiveSystemRoute('/contract-sales'), true);
  assert.equal(scope.activeNavigationHrefs.filter(path => path === '/contract-sales').length, 1);
  assert.deepEqual(navItems.filter(item => item.href === '/contract-sales').map(item => item.labelKey), ['nav.contractSales']);
});

test('only Admin, Company Owner and Sales Director have route permission, including when other roles have page overrides', () => {
  for (const role of [...appRoles, null]) {
    const allowed = reportRoles.includes(role);
    assert.equal(permissions.canAccessRoute('/contract-sales', role), allowed, String(role));
    assert.equal(permissions.canAccessRouteWithOverrides('/contract-sales', role, [{ route_path: '/contract-sales', can_access: true }]), allowed, `${role} override`);
  }
});

test('the server page rejects a denied strict profile check before rendering the financial workspace', async () => {
  const redirected = Symbol('redirected');
  let guardCalls = 0;
  const { default: Page } = load('../src/app/contract-sales/page.tsx', {
    'react/jsx-runtime': jsx,
    'next/navigation': { redirect: path => { assert.equal(path, '/unauthorized'); throw redirected; } },
    '@/components/intake/RegistrationShell': { RegistrationShell: () => { throw new Error('Unauthorized shell rendered'); } },
    '@/components/workflow/ContractSalesWorkspace': { ContractSalesWorkspace: () => { throw new Error('Unauthorized report rendered'); } },
    '@/lib/reports/contractSalesServer': { requireContractSalesAccess: async () => { guardCalls++; return { ok: false, status: 403 }; } },
  });
  await assert.rejects(Page(), error => error === redirected);
  assert.equal(guardCalls, 1);
});

for (const role of reportRoles) test(`${role} server page uses the strict guard and the existing authenticated shell`, async () => {
  const Shell = () => null, Report = () => null;
  const { default: Page } = load('../src/app/contract-sales/page.tsx', {
    'react/jsx-runtime': jsx,
    'next/navigation': { redirect: () => { throw new Error('Allowed user redirected'); } },
    '@/components/intake/RegistrationShell': { RegistrationShell: Shell },
    '@/components/workflow/ContractSalesWorkspace': { ContractSalesWorkspace: Report },
    '@/lib/reports/contractSalesServer': { requireContractSalesAccess: async () => ({ ok: true, role, user: { email: 'owner@example.invalid' }, profile: { full_name: 'Owner', username: 'owner' } }) },
  });
  const rendered = await Page();
  assert.equal(rendered.type, Shell);
  assert.equal(rendered.props.role, role);
  assert.equal(rendered.props.userName, 'Owner');
  assert.equal(rendered.props.children.type, Report);
});
