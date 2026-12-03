import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';
import { projectListFixture, uuid } from './helpers/project-list-fixture.mjs';
import { fixture as overviewFixture } from './project-overview-fixture.mjs';

const load = typeScriptModules();
const dates = load('lib/workflow/projectDate');
const filters = load('lib/dashboard/projectRegistrationFilters');
const { sortProjectsByRegistration } = load('lib/dashboard/outdoorProjectFilters');
const { formatBusinessDateTime } = load('lib/dates');
const entered = '2026-12-03T08:00:00Z';

test('valid original dates stay separate from actual creation time and invalid legacy dates fall back safely', () => {
  const historical = { project_date: '2024-02-29', created_at: entered };
  assert.equal(dates.originalProjectDate(historical), '2024-02-29');
  assert.equal(dates.projectRegistrationDate(historical), '2024-02-29');
  assert.equal(dates.projectRegistrationTimestamp(historical), Date.parse('2024-02-29T00:00:00+03:00'));
  assert.equal(dates.formatProjectRegistrationDate(historical, formatBusinessDateTime), '29/02/2024');
  assert.equal(historical.created_at, entered);
  for (const project_date of [undefined, null, '', '2025-02-29', '2026-02-30', '0000-01-01', '2026-01-01T00:00:00Z', 'bad']) {
    const project = { project_date, created_at: entered };
    assert.equal(dates.originalProjectDate(project), null);
    assert.equal(dates.projectRegistrationDate(project), entered);
    assert.equal(dates.formatProjectRegistrationDate(project, formatBusinessDateTime), formatBusinessDateTime(entered));
  }
});

test('original dates select the historic Baghdad month without changing employee attribution or normal dates', () => {
  const old = { project_date: '2025-12-31', created_at: entered, created_by: 'indoor', registeredBy: 'Indoor employee' };
  const normal = { created_at: '2025-12-31T21:00:00Z', created_by: 'outdoor', registeredBy: 'Outdoor employee' };
  assert.deepEqual(filters.projectRegistrationOptions([old, normal]), {
    months: ['2026-01', '2025-12'], creators: [{ id: 'indoor', name: 'Indoor employee' }, { id: 'outdoor', name: 'Outdoor employee' }],
  });
  assert.equal(filters.matchesProjectRegistration(old, '2025-12', 'indoor'), true);
  assert.equal(filters.matchesProjectRegistration(old, '2026-12', 'indoor'), false);
  assert.equal(filters.matchesProjectRegistration(old, '2025-12', 'outdoor'), false);
  assert.equal(filters.matchesProjectRegistration(normal, '2026-01', 'outdoor'), true);
});

test('registration order uses original calendar dates at Baghdad midnight and keeps equal-date input stable', () => {
  const rows = [
    { id: 'late-entry-old-project', project_date: '2026-01-01', created_at: entered },
    { id: 'normal-before-midnight', created_at: '2025-12-31T20:59:59Z' },
    { id: 'same-original-date', project_date: '2026-01-01', created_at: '2026-12-02T08:00:00Z' },
    { id: 'normal-after-midnight', created_at: '2025-12-31T21:00:01Z' },
  ];
  const before = structuredClone(rows);
  assert.deepEqual(sortProjectsByRegistration(rows, 'oldest').map(row => row.id), ['normal-before-midnight', 'late-entry-old-project', 'same-original-date', 'normal-after-midnight']);
  assert.deepEqual(sortProjectsByRegistration(rows, 'newest').map(row => row.id), ['normal-after-midnight', 'late-entry-old-project', 'same-original-date', 'normal-before-midnight']);
  assert.deepEqual(rows, before);
});

test('workspace summary pagination and focus use historical dates while retaining actual entry metadata', async () => {
  const x = projectListFixture({ count: 30 });
  const originalCreatedAt = x.tables.projects[29].created_at;
  x.tables.projects[29].project_date = '2020-01-15';
  const first = await x.get('?view=projects');
  assert.equal(first.status, 200);
  assert.equal(first.body.projects.some(row => row.id === uuid(30)), false);
  const focused = await x.get(`?view=projects&focus=${uuid(30)}`);
  assert.equal(focused.body.pagination.page, 2);
  const project = focused.body.projects.find(row => row.id === uuid(30));
  assert.equal(project.project_date, '2020-01-15');
  assert.equal(project.created_at, originalCreatedAt);
  assert.equal(focused.body.projects.at(-1).id, uuid(30));
  const oldest = await x.get('?view=projects&order=oldest');
  assert.equal(oldest.body.projects[0].id, uuid(30));
  const full = await x.get();
  const dashboard = await x.get('?view=dashboard');
  for (const response of [full, dashboard]) {
    const imported = response.body.projects.at(-1);
    assert.equal(imported.id, uuid(30));
    assert.equal(imported.project_date, '2020-01-15');
    assert.equal(imported.created_at, originalCreatedAt);
  }
});

test('project overview retains original date and current entry timestamp independently of frozen documents', async () => {
  const x = overviewFixture();
  x.tables.projects[0].project_date = '2023-05-10';
  const before = structuredClone(x.tables);
  const result = await x.get('?section=overview');
  const body = await result.json();
  assert.equal(result.status, 200);
  assert.equal(body.project.project_date, '2023-05-10');
  assert.equal(body.project.created_at, before.projects[0].created_at);
  assert.deepEqual(x.tables, before);
});

test('historical date display identifies the old project and keeps its actual entry time; ordinary display is unchanged', () => {
  const { ProjectRegistrationDate } = typeScriptModules({
    'react/jsx-runtime': jsxRuntime,
    '@/components/i18n/I18nProvider': { useI18n: () => ({ term: value => value, formatDateTime: formatBusinessDateTime }) },
  })('components/workflow/ProjectRegistrationDate');
  const old = renderToStaticMarkup(React.createElement(ProjectRegistrationDate, { project: { project_date: '2024-02-29', created_at: entered } }));
  assert.match(old, /dateTime="2024-02-29"/);
  assert.match(old, /29\/02\/2024/);
  assert.match(old, /Old project/);
  assert.match(old, /Entered into system/);
  assert.match(old, /dateTime="2026-12-03T08:00:00Z"/);
  assert.match(old, /03\/12\/2026, 11:00/);
  const ordinary = renderToStaticMarkup(React.createElement(ProjectRegistrationDate, { project: { created_at: entered }, className: 'current-date' }));
  assert.equal(ordinary, '<time dateTime="2026-12-03T08:00:00Z" dir="ltr" class="current-date">03/12/2026, 11:00</time>');
});
