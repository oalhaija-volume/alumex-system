import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const employee = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Branch accountant', username: 'branch.accountant',
 email: 'branch.accountant@example.invalid', role: 'Accountant', branch: 'Rasafa', status: 'Active', is_active: true, updated_at: '2026-12-05T10:00:00Z' };

function render({ selectedRole = '', editing = false, savedRole = 'Accountant', branch = 'Rasafa', locale = 'en' } = {}) {
 const modules = typeScriptModules({
  react: { ...React, useState(initial) {
   const state = React.useState(initial);
   if (initial === '' && selectedRole) return [selectedRole, () => {}];
   if (initial === null && editing) return [employee.id, () => {}];
   return state;
  } },
  'react/jsx-runtime': jsx,
  '@/components/i18n/I18nProvider': { useI18n: () => ({ term: value => value, locale }) },
  '@/components/auth/useCurrentRole': { useCurrentRole: () => ({ role: 'Admin', userId: 'actor' }) },
  './ui': { Workspace: ({ children }) => children, Notice: () => null,
   useResource: () => ({ data: { users: [{ ...employee, role: savedRole, branch }] }, error: '', loading: false }) },
 });
 return renderToStaticMarkup(React.createElement(modules('components/workflow/EmployeeWorkspace').EmployeeWorkspace));
}

test('creating an Accountant requires choosing a branch and explains the contract boundary', () => {
 const markup = render({ selectedRole: 'Accountant' });
 assert.match(markup, /<select name="branch"[^>]*aria-describedby="new-employee-branch-help"[^>]*required/);
 for (const branch of ['Rasafa', 'Karkh', 'Najaf']) assert.match(markup, new RegExp(`<option value="${branch}">`));
 assert.match(markup, /Accountants can see contracts from their assigned branch only/);
 assert.doesNotMatch(markup, /contracts from all branches/);
});

for (const branch of ['Rasafa', 'Karkh']) test(`editing an Accountant retains the saved ${branch} selection and requires a branch`, () => {
 const markup = render({ editing: true, branch });
 assert.match(markup, /<select name="branch"[^>]*aria-describedby="employee-branch-help-[^"]+"[^>]*required/);
 assert.match(markup, new RegExp(`<option value="${branch}" selected="">${branch}</option>`));
 assert.match(markup, new RegExp(`Branch: ${branch}`));
 assert.match(markup, /Finance page only · contracts from this branch only/);
 assert.doesNotMatch(markup, /contracts from all branches/);
});

test('unassigned Accountant cards explain why a branch must be assigned', () => {
 const markup = render({ branch: null });
 assert.match(markup, /Branch: Not assigned/);
 assert.match(markup, /Assign a branch to give this accountant access to contracts/);
 assert.doesNotMatch(markup, /contracts from all branches/);
});

for (const role of ['Finance Manager', 'CFO', 'Finance / Accountant']) test(`${role} keeps central finance access without a branch selector`, () => {
 const markup = render({ selectedRole: role, savedRole: role, editing: true, branch: null });
 assert.doesNotMatch(markup, /<select name="branch"/);
 assert.match(markup, /Finance page only · contracts from all branches/);
});

test('Accountant branch guidance is localized in Arabic', () => {
 const markup = render({ selectedRole: 'Accountant', locale: 'ar' });
 assert.match(markup, /الفرع مطلوب. يمكن للمحاسب الاطلاع على عقود فرعه فقط/);
 assert.match(markup, /صفحة المالية فقط · عقود الفرع المحدد فقط/);
 assert.doesNotMatch(markup, /Accountants can see contracts|Finance page only/);
});
