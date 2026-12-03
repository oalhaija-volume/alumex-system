import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function fixture({ initialState = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['existing-tree'], custom: 'retained' }, pathname = '/projects' } = {}) {
  const original = Object.fromEntries(['window', 'document', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame'].map(key => [key, globalThis[key]]));
  const browser = new EventTarget();
  let location = new URL(pathname, 'http://localhost:3003');
  Object.defineProperty(browser, 'location', { get: () => location });
  browser.scrollX = 0; browser.scrollY = 0; browser.innerHeight = 700;
  browser.scrollTo = ({ left, top }) => { browser.scrollX = left; browser.scrollY = top; browser.dispatchEvent(new Event('scroll')); };
  const stack = [{ url: location.href, state: structuredClone(initialState) }];
  let index = 0;
  // Emulate Next's documented native-history integration: keep its router tree
  // on application push/replace calls while retaining caller-supplied state.
  const keepNext = state => ({ __NA: stack[index].state?.__NA, __PRIVATE_NEXTJS_INTERNALS_TREE: stack[index].state?.__PRIVATE_NEXTJS_INTERNALS_TREE, ...state });
  const history = {
    scrollRestoration: 'auto',
    get state() { return stack[index].state; },
    get length() { return stack.length; },
    pushState(state, _, destination) { const saved = structuredClone(keepNext(state)); location = new URL(destination ?? location.href, location); stack.splice(index + 1); stack.push({ url: location.href, state: saved }); index++; },
    replaceState(state, _, destination) { const saved = structuredClone(keepNext(state)); location = new URL(destination ?? location.href, location); stack[index] = { url: location.href, state: saved }; },
    go(offset) { index += offset; location = new URL(stack[index].url); browser.dispatchEvent(new Event('popstate')); },
  };
  browser.history = history;
  const doc = { body: { scrollHeight: 3000 }, documentElement: { scrollHeight: 3000 } };
  const observers = new Set(), frames = new Map(); let frameId = 0;
  globalThis.window = browser; globalThis.document = doc;
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; } observe() { observers.add(this); } disconnect() { observers.delete(this); } };
  globalThis.requestAnimationFrame = callback => { const id = ++frameId; frames.set(id, callback); return id; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  const exports = {};
  const code = ts.transpileModule(readFileSync('src/lib/navigation/historyState.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('exports', code)(exports);
  const dispose = exports.installNavigationHistory();
  return { api: exports, browser, history, stack, doc,
    frame() { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback()); },
    resize() { [...observers].forEach(observer => observer.callback()); },
    close() { dispose(); for (const [key, value] of Object.entries(original)) { if (value === undefined) Reflect.deleteProperty(globalThis, key); else globalThis[key] = value; } },
  };
}

test('Back and Forward restore independent filters for each entry without losing the Next router tree', () => {
  const f = fixture();
  try {
    f.api.setNavigationUser('admin');
    f.api.writeNavigationState('projects.search', 'Original project');
    f.api.writeNavigationState('projects.page', 3);
    const source = f.api.getNavigationEntryId();
    f.history.pushState({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['project-tree'], custom: 'destination' }, '', '/projects/one');
    assert.equal(f.history.length, 2);
    assert.notEqual(f.api.getNavigationEntryId(), source);
    assert.equal(f.api.readNavigationState('projects.search', ''), '');
    f.api.writeNavigationState('project.section', 'measurements');
    f.history.go(-1);
    assert.equal(f.api.readNavigationState('projects.search', ''), 'Original project');
    assert.equal(f.api.readNavigationState('projects.page', 1), 3);
    assert.deepEqual(f.history.state.__PRIVATE_NEXTJS_INTERNALS_TREE, ['existing-tree']);
    assert.equal(f.history.state.custom, 'retained');
    f.history.go(1);
    assert.equal(f.api.readNavigationState('project.section', 'overview'), 'measurements');
    assert.deepEqual(f.history.state.__PRIVATE_NEXTJS_INTERNALS_TREE, ['project-tree']);
  } finally { f.close(); }
});

test('new entries at the same URL start fresh and query replacements keep the current entry controls', () => {
  const f = fixture();
  try {
    f.api.setNavigationUser('employee');
    f.api.writeNavigationState('search', 'first entry');
    const source = f.api.getNavigationEntryId();
    f.history.pushState(f.history.state, '', '/projects');
    assert.notEqual(f.api.getNavigationEntryId(), source);
    assert.equal(f.api.readNavigationState('search', ''), '');
    f.api.writeNavigationState('search', 'second entry');
    f.history.replaceState({}, '', '/projects?sort=oldest#selected');
    assert.equal(f.history.length, 2);
    assert.equal(f.api.readNavigationState('search', ''), 'second entry');
    assert.equal(f.history.state.__NA, true);
    f.history.go(-1);
    assert.equal(f.api.readNavigationState('search', ''), 'first entry');
  } finally { f.close(); }
});

test('an account change cannot restore another employee view controls', () => {
  const f = fixture();
  try {
    f.api.setNavigationUser('employee-one');
    f.api.writeNavigationState('search', 'private query');
    f.history.pushState({}, '', '/projects/one');
    f.api.setNavigationUser('employee-two');
    f.history.go(-1);
    assert.equal(f.api.hasNavigationState('search'), false);
    assert.equal(f.api.readNavigationState('search', ''), '');
    f.api.writeNavigationState('search', 'second employee query');
    assert.equal(f.api.readNavigationState('search', ''), 'second employee query');
  } finally { f.close(); }
});

test('scroll restoration waits for the destination and delayed content, then respects user input', () => {
  const f = fixture();
  try {
    f.api.setNavigationUser('operation');
    f.browser.scrollY = 1600;
    f.browser.dispatchEvent(new Event('scroll'));
    f.history.pushState({}, '', '/projects/one');
    f.browser.scrollY = 0;
    f.history.go(-1);
    f.api.completeNavigation('/projects/one'); f.frame();
    assert.equal(f.browser.scrollY, 0);
    f.doc.body.scrollHeight = f.doc.documentElement.scrollHeight = 500;
    f.api.completeNavigation('/projects'); f.frame();
    assert.equal(f.browser.scrollY, 0);
    f.api.writeNavigationState('filter', 'all');
    f.api.completeNavigation('/projects');
    f.doc.body.scrollHeight = f.doc.documentElement.scrollHeight = 3200;
    f.resize(); f.frame();
    assert.equal(f.browser.scrollY, 1600);
    f.history.go(1); f.history.go(-1);
    f.api.completeNavigation('/projects');
    f.browser.dispatchEvent(new Event('wheel')); f.browser.scrollY = 50;
    f.resize(); f.frame();
    assert.equal(f.browser.scrollY, 50);
  } finally { f.close(); }
});

test('the device workspace keeps its own scroll metadata while using shared view state', () => {
  const f = fixture({ pathname: '/offline?path=%2Fprojects', initialState: { __NA: true, __alumexOffline: { id: 'device-entry', scrollY: 800 } } });
  try {
    f.api.setNavigationUser('outdoor'); f.api.writeNavigationState('search', 'device search');
    assert.deepEqual(f.history.state.__alumexOffline, { id: 'device-entry', scrollY: 800 });
    f.browser.scrollY = 500; f.browser.dispatchEvent(new Event('scroll'));
    f.history.pushState({ ...f.history.state, __alumexOffline: { id: 'next-device-entry', scrollY: 0 } }, '', '/offline?path=%2Fintake');
    f.history.go(-1); f.api.completeNavigation('/offline'); f.frame();
    assert.equal(f.browser.scrollY, 500);
    assert.equal(f.api.readNavigationState('search', ''), 'device search');
  } finally { f.close(); }
});

test('cold document restoration waits for matching initial authentication without erasing saved controls', () => {
  const f = fixture({ initialState: { __NA: true, __alumexView: {
    id: 'stored-entry', url: '/projects', user: 'employee', values: { search: 'Saved controls' }, revision: 2, x: 0, y: 800,
  } } });
  try {
    assert.equal(f.api.hasNavigationState('search'), true, 'Deep-link initialization must not erase a retained entry while auth resolves');
    assert.equal(f.api.readNavigationState('search', ''), '', 'Values stay private until the employee is verified');
    f.api.setNavigationUser('employee');
    assert.equal(f.api.getNavigationEntryId(), 'stored-entry');
    assert.equal(f.api.readNavigationState('search', ''), 'Saved controls');
    f.api.completeNavigation('/projects'); f.frame();
    assert.equal(f.browser.scrollY, 800);
  } finally { f.close(); }
});

test('a back-forward cached document resumes its saved viewport without requiring a React remount', () => {
  const f = fixture();
  try {
    f.api.setNavigationUser('employee');
    f.browser.scrollY = 900; f.browser.dispatchEvent(new Event('pagehide'));
    f.browser.scrollY = 0;
    f.browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    f.api.completeNavigation('/projects'); f.frame();
    assert.equal(f.browser.scrollY, 900);
  } finally { f.close(); }
});

test('an immediate online scroll survives Back into the device workspace and Forward again', () => {
  const f = fixture({ pathname: '/offline?path=%2Fprojects' });
  try {
    f.api.setNavigationUser('employee');
    f.history.pushState({}, '', '/projects/one');
    f.browser.scrollY = 700;
    f.history.go(-1);
    f.history.go(1);
    f.api.completeNavigation('/projects/one'); f.frame();
    assert.equal(f.browser.scrollY, 700);
  } finally { f.close(); }
});
