import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

test('notification links preserve new-tab and modified-click behavior while ordinary clicks use the workspace router', () => {
  const navigations = [];
  const item = { id: 'notice', read_at: '2026-12-03', title_key: 'Assignment', created_at: '2026-12-03', payload: {} };
  const dependencies = {
    react: { useSyncExternalStore: (_subscribe, snapshot) => snapshot() },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'next/link': { default: 'a' },
    '@/components/i18n/I18nProvider': { useI18n: () => ({ term: value => value, formatNumber: String, formatDateTime: String }) },
    '@/lib/notifications/client': { getNotifications: () => ({ items: [item], unread: 0, role: 'Outdoor Sales' }), getServerNotifications() {}, subscribeNotifications() {}, dismissNotificationAlert() {}, markNotificationsRead() {} },
    '@/lib/notifications/delivery': { notificationLink: () => '/initial-measurements/project', notificationTitle: value => value },
  };
  const source = ts.transpileModule(readFileSync('src/components/notifications/NotificationCenter.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', source)(name => { assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name]; }, exports);
  const tree = exports.NotificationCenter({ onNavigate: path => navigations.push(path) });
  const link = nodes(tree, node => node.props?.href)[0];
  for (const patch of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 },
    { defaultPrevented: true }, { currentTarget: { target: '_blank', hasAttribute: () => false } },
    { currentTarget: { target: '', hasAttribute: name => name === 'download' } }]) {
    const event = { button: 0, defaultPrevented: false, currentTarget: { target: '', hasAttribute: () => false }, preventDefault() { this.defaultPrevented = true; }, ...patch };
    link.props.onClick(event);
  }
  assert.deepEqual(navigations, []);
  const event = { button: 0, currentTarget: { target: '', hasAttribute: () => false }, preventDefault() { this.defaultPrevented = true; } };
  link.props.onClick(event);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(navigations, ['/initial-measurements/project']);
});

function nodes(node, predicate, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  for (const child of [node.props?.children].flat(Infinity)) nodes(child, predicate, found);
  return found;
}

function shell({ online = false, device = true, role = 'Sales Manager' } = {}) {
  const pushes = [], assigned = [];
  const browser = { location: { href: 'http://localhost:3003/dashboard', origin: 'http://localhost:3003', assign: href => assigned.push(href) } };
  const source = ts.transpileModule(readFileSync('src/components/intake/RegistrationShell.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const dependencies = {
    react: { useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}], useRef: () => ({ current: null }), useEffect() {} },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'next/link': { default: 'a' }, 'next/navigation': { usePathname: () => '/dashboard', useRouter: () => ({ push: href => pushes.push(href) }) },
    '@/components/notifications/NotificationCenter': { NotificationCenter: 'Notifications' },
    '@/lib/offline/device': { isOfflineDevice: () => device },
    '@/components/workflow/OutdoorWorkspaceNav': { OutdoorWorkspaceNav: 'OutdoorNav' },
    '@/components/offline/useFieldState': { useFieldState: () => null },
    '@/components/workflow/MobileOutdoorContext': { MobileOutdoorProvider: 'Provider' },
    '@/components/workflow/SalesReminders': { SalesReminders: 'Reminders' },
    '@/components/offline/OfflineStatus': { OfflineStatus: 'OfflineStatus' },
    '@/components/offline/IndoorOnlineWorkspace': { IndoorOnlineWorkspace: 'IndoorOnlineWorkspace' },
    '@/lib/offline/client': { isFieldOnline: () => online },
    '@/lib/offline/policy': { canUseOfflineWorkspace: value => !['Admin', 'Indoor Sales'].includes(value) },
    '@/components/offline/FieldLogoutButton': { FieldLogoutButton: 'Logout' },
    '@/lib/auth/roles': typeScriptModules()('lib/auth/roles'),
    '@/lib/auth/permissions': { canAccessRoute: () => true, canAccessRouteWithOverrides: () => true, canDownloadDesktopApp: () => false },
    '@/components/i18n/LanguageSwitcher': { LanguageSwitcher: 'LanguageSwitcher' },
    '@/components/i18n/I18nProvider': { useI18n: () => ({ locale: 'en', term: value => value }) },
    '@/lib/systemScope': { isActiveSystemRoute: path => ['/projects', '/dashboard', '/intake', '/mini-crm', '/hr', '/operations'].includes(path) },
  };
  const exports = {};
  new Function('require', 'exports', 'window', source)(name => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
    return dependencies[name];
  }, exports, browser);
  const tree = exports.RegistrationShell({ role });
  const main = nodes(tree, node => node.type === 'main')[0];
  function event(href, patch = {}) {
    const link = { target: '', hasAttribute: () => false, getAttribute: () => href, ...patch.link };
    const value = { button: 0, defaultPrevented: false, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
      target: { closest: () => link }, currentTarget: link, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...patch };
    return value;
  }
  return { pushes, assigned, tree, main, event };
}

test('offline page links keep query and project focus while native modified, target and download actions remain untouched', () => {
  const x = shell(), href = '/projects?page=3&order=oldest#project-focus';
  const normal = x.event(href); x.main.props.onClickCapture(normal);
  assert.equal(normal.defaultPrevented, true);
  assert.deepEqual(x.assigned, ['/offline?path=' + encodeURIComponent(href)]);
  for (const patch of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { button: 1 },
    { defaultPrevented: true }, { link: { target: '_blank' } }, { link: { hasAttribute: name => name === 'download' } }]) {
    const event = x.event(href, patch); x.main.props.onClickCapture(event);
  }
  assert.equal(x.assigned.length, 1);
  for (const untouched of ['/api/projects/download', '/offline?path=%2Fprojects', '/auth/logout', '/logos/AlumexLogo.svg',
    '/projects?__alumex_online=1&page=3', '//outside.example/projects', '#project-focus']) {
    const event = x.event(untouched); x.main.props.onClickCapture(event);
    assert.equal(event.defaultPrevented, false, untouched);
  }
  assert.equal(x.assigned.length, 1);
});

test('online and online-only users retain normal Next link navigation', () => {
  for (const options of [{ online: true }, { role: 'Admin' }, { role: 'Indoor Sales' }, { device: false }]) {
    const x = shell(options), event = x.event('/projects'); x.main.props.onClickCapture(event);
    assert.equal(event.defaultPrevented, false);
    assert.deepEqual(x.assigned, []);
  }
});

test('Outdoor navigation uses the Next router online and the explicit saved workspace offline', () => {
  for (const online of [true, false]) {
    const x = shell({ role: 'Outdoor Sales', online });
    const navigation = nodes(x.tree, node => node.type === 'OutdoorNav')[0];
    navigation.props.onNavigate('/projects');
    assert.deepEqual(x.pushes, online ? ['/projects'] : []);
    assert.deepEqual(x.assigned, online ? [] : ['/offline?path=%2Fprojects']);
  }
});

test('sidebar modified clicks remain native even when the device is offline', () => {
  const x = shell(), link = nodes(x.tree, node => node.type === 'a' && node.props.href === '/projects')[0];
  const modified = x.event('/projects', { metaKey: true }); link.props.onClick(modified);
  assert.equal(modified.defaultPrevented, false); assert.deepEqual(x.assigned, []);
  const normal = x.event('/projects'); link.props.onClick(normal);
  assert.equal(normal.defaultPrevented, true); assert.deepEqual(x.assigned, ['/offline?path=%2Fprojects']);
});

test('service worker fallback keeps the requested query in the saved workspace destination', async () => {
  const listeners = {}, requested = [];
  const saved = new Response('<html>public shell</html>');
  let writes = 0;
  const caches = { open: async () => ({ match: async () => saved.clone(), put: async () => { writes++; } }), match: async () => saved.clone() };
  const self = { navigator: { userAgent: 'Windows', onLine: false }, location: { origin: 'http://localhost:3003' },
    addEventListener: (type, handler) => { listeners[type] = handler; } };
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches, URL, Response, AbortController, Date, setTimeout, clearTimeout,
    fetch: async request => { requested.push(request.url); throw new Error('Offline'); } });
  const path = '/projects?page=3&order=oldest&q=older%20client';
  let response;
  listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: self.location.origin + path }, respondWith: value => { response = value; } });
  const result = await response;
  assert.equal(result.status, 302);
  assert.equal(result.headers.get('location'), self.location.origin + '/offline?path=' + encodeURIComponent(path));
  assert.deepEqual(requested, [self.location.origin + path]); assert.equal(writes, 0);
});
