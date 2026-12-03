import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';

export function typeScriptModules(dependencies = {}) {
  const cache = new Map();
  function load(url) {
    if (!existsSync(url) && url.pathname.endsWith('.ts')) url = new URL(url.href.replace(/\.ts$/, '.tsx'));
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {};
    cache.set(url.href, exports);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    new Function('require', 'exports', source)(name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('@/')) return load(new URL(`../../src/${name.slice(2)}.ts`, import.meta.url));
      if (name.startsWith('.')) return load(new URL(`${name}.ts`, url));
      throw new Error(`Unexpected dependency: ${name}`);
    }, exports);
    return exports;
  }
  return path => load(new URL(`../../src/${path}.ts`, import.meta.url));
}
