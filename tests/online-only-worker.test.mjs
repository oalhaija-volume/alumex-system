import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function worker(network) {
  const handlers = new Map(), requests = [], lifecycle = [];
  const retained = { accounts: { sajjad: { queue: [{ id: 'saved-registration' }] } }, oldShell: '<form>Old offline intake</form>' };
  const original = structuredClone(retained);
  const forbidden = new Proxy({}, { get() { throw new Error('The retirement worker must not read or modify retained storage.'); } });
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    URL, caches: forbidden, indexedDB: forbidden,
    self: {
      location: { origin: 'https://www.alumexflow.com' },
      addEventListener(name, callback) { handlers.set(name, callback); },
      skipWaiting() { lifecycle.push('skipWaiting'); return Promise.resolve(); },
      clients: { claim() { lifecycle.push('claim'); return Promise.resolve(); } },
    },
    fetch(request, options) {
      requests.push({ request, options });
      return network(request, options);
    },
  });
  return {
    requests, lifecycle,
    async lifecycleEvent(name) {
      let pending;
      handlers.get(name)({ waitUntil(value) { pending = value; } });
      await pending;
    },
    request(path, method = 'GET') {
      const request = { url: new URL(path, 'https://www.alumexflow.com').href, method };
      let response;
      handlers.get('fetch')({ request, respondWith(value) { response = value; } });
      return response;
    },
    assertRetained() { assert.deepEqual(retained, original); },
  };
}

test('retirement worker activates immediately without accessing stored projects or cached shells', async () => {
  const runtime = worker(async () => new Response('Online'));
  await runtime.lifecycleEvent('install');
  await runtime.lifecycleEvent('activate');
  assert.deepEqual(runtime.lifecycle, ['skipWaiting', 'claim']);
  assert.deepEqual(runtime.requests, []);
  runtime.assertRetained();
});

test('pages, static assets and saves reach the network with browser caching disabled', async () => {
  const runtime = worker(async request => new Response(`Live ${request.method} ${new URL(request.url).pathname}`));
  for (const [path, method] of [['/dashboard', 'GET'], ['/offline?path=/intake', 'GET'], ['/_next/static/chunks/page.js', 'GET'], ['/api/sales-intake', 'POST'], ['/api/workspace', 'PATCH']]) {
    const response = await runtime.request(path, method);
    assert.equal(await response.text(), `Live ${method} ${new URL(path, 'https://www.alumexflow.com').pathname}`);
    const call = runtime.requests.at(-1);
    assert.equal(call.request.method, method);
    assert.equal(call.options.cache, 'no-store');
  }
  runtime.assertRetained();
});

test('network failures never fall back to retained forms or project data', async () => {
  const runtime = worker(async () => { throw new TypeError('Network unavailable'); });
  for (const path of ['/dashboard', '/offline?path=/intake', '/initial-measurements/11111111-1111-4111-8111-111111111111']) {
    await assert.rejects(runtime.request(path), /Network unavailable/);
  }
  runtime.assertRetained();
});

test('the retirement worker leaves requests for other origins to the browser', () => {
  const runtime = worker(async () => { throw new Error('Unexpected network interception'); });
  assert.equal(runtime.request('https://example.com/image.png'), undefined);
  assert.equal(runtime.requests.length, 0);
  runtime.assertRetained();
});
