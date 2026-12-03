import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function modules() {
  const cache = new Map();
  const load = path => {
    if (cache.has(path)) return cache.get(path);
    const exports = {};
    cache.set(path, exports);
    const code = ts.transpileModule(readFileSync(path, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', code)(name => {
      if (name === '@/lib/systemScope') return load('src/lib/systemScope.ts');
      if (name === './navigation') return load('src/lib/offline/navigation.ts');
      throw new Error('Unexpected dependency: ' + name);
    }, exports);
    return exports;
  };
  return { ...load('src/lib/offline/navigation.ts'), ...load('src/lib/offline/history.ts') };
}

function fixture(initial = '/offline?path=%2Fdashboard') {
  const api = modules();
  let url = new URL(initial, 'http://localhost:3003');
  const tree = { route: 'offline', children: ['retained-next-tree'] };
  const entries = [{ url, state: { __NA: true, tree, custom: 'retained', __alumexView: { id: 'root-view' } } }];
  let index = 0, identity = 0, frame = 0, timer = 0;
  const listeners = new Map(), frames = new Map(), timers = new Map();
  const observations = [], navigations = [];
  const emit = name => { for (const listener of listeners.get(name) ?? []) listener({ type: name }); };
  const browser = {
    get location() { return url; },
    crypto: { randomUUID: () => 'entry-' + ++identity },
    scrollX: 0, scrollY: 0, availableHeight: 3000,
    document: { body: {} },
    history: {
      scrollRestoration: 'auto',
      get state() { return entries[index].state; },
      get length() { return entries.length; },
      replaceState(state, title, target) { url = new URL(target, url); entries[index] = { state, url }; },
      pushState(state, title, target) { url = new URL(target, url); entries.splice(index + 1); entries.push({ state, url }); index++; },
      back() { if (index > 0) { url = entries[--index].url; emit('popstate'); } },
      forward() { if (index < entries.length - 1) { url = entries[++index].url; emit('popstate'); } },
    },
    addEventListener(name, callback) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(callback); },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback); },
    requestAnimationFrame(callback) { frames.set(++frame, callback); return frame; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(callback) { timers.set(++timer, callback); return timer; },
    clearTimeout(id) { timers.delete(id); },
    scrollTo(position) { browser.scrollX = position.left; browser.scrollY = Math.min(position.top, browser.availableHeight); emit('scroll'); },
  };
  const previousObserver = globalThis.MutationObserver;
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; observations.push(this); }
    observe() { this.active = true; }
    disconnect() { this.active = false; }
  };
  const controller = api.createOfflineHistory(browser, navigation => navigations.push(navigation));
  const flush = () => { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(); };
  return { api, browser, controller, entries, navigations, tree, listeners, flush,
    mutate: () => { for (const observer of observations) if (observer.active) observer.callback(); },
    dispose() { controller.dispose(); globalThis.MutationObserver = previousObserver; }, emit };
}

test('device navigation pushes screens, Back and Forward render each destination without adding entries', () => {
  const x = fixture();
  try {
    x.flush();
    assert.deepEqual(x.navigations, [{ path: '/dashboard', kind: 'initial' }]);
    assert.equal(x.controller.navigate('/projects'), true); x.flush();
    assert.equal(x.controller.navigate('/projects'), false);
    assert.equal(x.browser.history.length, 2);
    const id = '11111111-1111-4111-8111-111111111111';
    assert.equal(x.controller.navigate('/initial-measurements/' + id), true); x.flush();
    assert.equal(x.browser.history.length, 3);
    x.browser.history.back(); x.flush();
    assert.deepEqual(x.navigations.at(-1), { path: '/projects', kind: 'traverse' });
    x.browser.history.back(); x.flush();
    assert.deepEqual(x.navigations.at(-1), { path: '/dashboard', kind: 'traverse' });
    x.browser.history.forward(); x.flush();
    assert.deepEqual(x.navigations.at(-1), { path: '/projects', kind: 'traverse' });
    assert.equal(x.browser.history.length, 3);
  } finally { x.dispose(); }
});

test('history writes retain Next and shared view-state metadata instead of clearing it', () => {
  const x = fixture();
  try {
    x.flush(); x.controller.navigate('/projects'); x.flush();
    for (const saved of x.entries) {
      assert.equal(saved.state.__NA, true);
      assert.equal(saved.state.tree, x.tree);
      assert.equal(saved.state.custom, 'retained');
      assert.deepEqual(saved.state.__alumexView, { id: 'root-view' });
      assert.ok(saved.state.__alumexOffline.id);
    }
    x.browser.history.back(); x.flush();
    assert.equal(x.browser.history.state.tree, x.tree);
  } finally { x.dispose(); }
});

test('each history entry restores its own scroll while newly opened screens start at the top', () => {
  const x = fixture();
  try {
    x.flush();
    x.browser.scrollTo({ left: 0, top: 640 });
    x.controller.navigate('/projects'); x.flush();
    assert.equal(x.browser.scrollY, 0);
    x.browser.scrollTo({ left: 0, top: 320 });
    x.browser.history.back(); x.flush();
    assert.equal(x.browser.scrollY, 640);
    x.browser.history.forward(); x.flush();
    assert.equal(x.browser.scrollY, 320);
  } finally { x.dispose(); }
});

test('scroll restoration waits for asynchronous content and cancels when the user takes over', () => {
  const x = fixture();
  try {
    x.flush(); x.browser.scrollTo({ left: 0, top: 900 });
    x.controller.navigate('/projects'); x.flush();
    x.browser.availableHeight = 100;
    x.browser.history.back(); x.flush();
    assert.equal(x.browser.scrollY, 100);
    x.browser.availableHeight = 3000; x.mutate(); x.flush();
    assert.equal(x.browser.scrollY, 900);
    x.controller.navigate('/intake'); x.flush();
    x.browser.availableHeight = 100; x.browser.history.back(); x.flush();
    x.emit('wheel');
    x.browser.availableHeight = 3000; x.mutate(); x.flush();
    assert.equal(x.browser.scrollY, 100);
  } finally { x.dispose(); }
});

test('native fragment entries keep the anchor jump and receive a separate identity for Back', () => {
  const x = fixture('/offline?path=%2Fprojects');
  try {
    x.flush(); x.browser.scrollTo({ left: 0, top: 400 });
    const original = x.browser.history.state.__alumexOffline.id;
    x.browser.history.pushState(x.browser.history.state, '', x.browser.location.href + '#project-one');
    x.emit('popstate'); x.flush();
    assert.deepEqual(x.navigations.at(-1), { path: '/projects#project-one', kind: 'push' });
    assert.notEqual(x.browser.history.state.__alumexOffline.id, original);
    x.browser.scrollTo({ left: 0, top: 900 });
    x.browser.history.back(); x.flush();
    assert.equal(x.browser.scrollY, 400);
    assert.equal(x.browser.history.length, 2);
  } finally { x.dispose(); }
});

test('returning to a device entry after the router unmounts it keeps the last viewport', () => {
  const x = fixture();
  let reopened;
  try {
    x.flush(); x.browser.scrollTo({ left: 0, top: 725 });
    x.browser.history.pushState({ __NA: true }, '', '/dashboard');
    x.emit('popstate'); x.controller.dispose();
    x.browser.history.back();
    reopened = x.api.createOfflineHistory(x.browser, navigation => x.navigations.push(navigation));
    x.flush();
    assert.deepEqual(x.navigations.at(-1), { path: '/dashboard', kind: 'traverse' });
    assert.equal(x.browser.scrollY, 725);
  } finally { reopened?.dispose(); x.dispose(); }
});

test('virtual queries, outer and legacy encoded fragments, and new-registration URLs round-trip', () => {
  const { readOfflineWorkspacePath, offlineWorkspaceUrl } = modules();
  const id = '11111111-1111-4111-8111-111111111111';
  const path = '/projects?stage=quotation&search=client#project-' + id;
  const encoded = new URL(offlineWorkspaceUrl(path), 'http://localhost:3003');
  assert.equal(readOfflineWorkspacePath(encoded), path);
  assert.equal(readOfflineWorkspacePath({ search: '?path=' + encodeURIComponent(path), hash: '#ignored' }), path);
  assert.equal(readOfflineWorkspacePath(new URL(offlineWorkspaceUrl('/initial-measurements/' + id, true), 'http://localhost:3003')), '/initial-measurements/' + id);
  assert.equal(readOfflineWorkspacePath({ search: '?path=https%3A%2F%2Fevil.example', hash: '' }), '/dashboard');
  assert.equal(readOfflineWorkspacePath({ search: '?project=invalid', hash: '' }), '/intake');
});

test('starting from an existing project URL does not invent an earlier app page or accept external pushes', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const x = fixture('/offline?project=' + id);
  try {
    x.flush();
    assert.deepEqual(x.navigations, [{ path: '/initial-measurements/' + id, kind: 'initial' }]);
    assert.equal(x.browser.history.length, 1);
    for (const path of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      assert.equal(x.controller.navigate(path), false);
    }
    assert.equal(x.browser.history.length, 1);
  } finally { x.dispose(); }
});

test('disposal retains current scroll, removes handlers and restores prior browser scroll behavior', () => {
  const x = fixture();
  x.flush(); x.browser.scrollTo({ left: 0, top: 450 }); x.dispose();
  assert.equal(x.browser.history.state.__alumexOffline.y, 450);
  assert.equal(x.browser.history.scrollRestoration, 'auto');
  for (const type of ['popstate', 'hashchange', 'scroll', 'pagehide', 'wheel', 'keydown']) assert.equal(x.listeners.get(type)?.size ?? 0, 0, type);
});
