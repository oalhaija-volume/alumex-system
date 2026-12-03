import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Browser connector tools are unavailable. Test real navigation components in
// an isolated local browser with inert screen/data fixtures and blocked writes.
const output = resolve('artifacts/qa-navigation-20261203');
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'device-entry.tsx'), `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{OfflineWorkspace}from'@/components/offline/OfflineWorkspace';import{installNavigationHistory,setNavigationUser}from'@/lib/navigation/historyState';installNavigationHistory();setNavigationUser('device-fixture');createRoot(document.getElementById('root')!).render(<I18nProvider><OfflineWorkspace/></I18nProvider>);`);
  writeFileSync(resolve(output, 'device-store.ts'), `const role=new URLSearchParams(location.search).get('qaRole')||'Sales Manager';const state={actor:{id:'${actorId}',name:'Navigation employee',role,branch:'Karkh'},outdoorSales:[],indoorSales:[],projects:[],openings:[],queue:[],syncedAt:null};export const readFieldState=async()=>state;export const activeFieldUser=()=>state.actor.id;`);
  writeFileSync(resolve(output, 'device-screen.tsx'), `import React from 'react';function Screen({title}:{title:string}){return <main style={{minHeight:3000,padding:24}}><h1>{title}</h1><p data-route>{location.pathname+location.search+location.hash}</p><a href="/dashboard" data-nav="dashboard">Dashboard route</a><div style={{height:1100}}/><a data-nav="project" href="/initial-measurements/${projectId}">Open project</a><p><a data-nav="history" href="/mini-crm#project-${projectId}">Open follow-up</a></p><div id="project-${projectId}" style={{marginTop:500}}>Project focus target</div><a href="/projects" data-nav="new-tab" target="_blank">Open projects in another tab</a><p><a href="/api/never" download="fixture.txt">Download</a></p></main>;}export const SalesDashboard=()=> <Screen title="Device dashboard"/>;export const ProjectWorkspace=()=> <Screen title="Device projects"/>;export const OutdoorMobileWorkspace=()=> <Screen title="Device assignments"/>;export const OutdoorProjectLog=()=> <Screen title="Device project log"/>;export const OutdoorProjects=()=> <Screen title="Device outdoor projects"/>;export const OutdoorIntake=({onRegistered}:{onRegistered:(id:string)=>void})=><><Screen title="Device new project"/><button onClick={()=>onRegistered('${projectId}')}>Finish registration</button></>;export const InitialMeasurements=()=> <Screen title="Device project measurements"/>;export const FollowUpWorkspace=()=> <Screen title="Device follow-up"/>;export const QuotationWorkspace=()=> <Screen title="Device quotation"/>;export function OutdoorWorkspaceNav({onNavigate}:{onNavigate:(path:string)=>void}){return <nav><button onClick={()=>onNavigate('/dashboard')}>Assignments</button><button onClick={()=>onNavigate('/project-log')}>Project log</button><button onClick={()=>onNavigate('/intake')}>New project</button></nav>;}export const NotificationCenter=()=>null;export const SalesReminders=()=>null;export const LanguageSwitcher=()=>null;export const SyncConflicts=()=>null;export const OfflineStatus=()=>null;export const IndoorOnlineWorkspace=()=>null;export const useNow=()=>Date.parse('2026-12-03T08:00:00Z');export const isOfflineDevice=()=>true;`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  const screen = resolve(output, 'device-screen.tsx');
  const aliases: Record<string, string> = Object.fromEntries([
    '@/components/workflow/OutdoorWorkspaceNav', '@/components/workflow/OutdoorMobileWorkspace', '@/components/workflow/OutdoorProjectLog', '@/components/workflow/OutdoorProjects',
    '@/components/notifications/NotificationCenter', '@/components/i18n/LanguageSwitcher', '@/components/intake/OutdoorIntake', '@/components/measurements/InitialMeasurements',
    '@/components/workflow/FollowUpWorkspace', '@/components/workflow/SalesReminders', '@/components/workflow/SalesDashboard', '@/components/workflow/ProjectWorkspace',
    '@/components/workflow/QuotationWorkspace', '@/components/workflow/ui', '@/lib/offline/device', './SyncConflicts', './OfflineStatus', './IndoorOnlineWorkspace',
  ].map(name => [name, screen]));
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: { 'device-navigation': resolve(output, 'device-entry.tsx') }, output: { path: output, filename: '[name].bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { ...aliases, '@/lib/offline/store': resolve(output, 'device-store.ts'), '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  writeFileSync(resolve(output, 'online-transport.ts'), `export const fieldFetch=(url:string,init?:RequestInit)=>fetch(url,init);export const isOfflineDevice=()=>false;export const isDeviceWorkspace=()=>false;export const isFieldOnline=()=>navigator.onLine;export const prepareOffline=async()=>null;export const deleteOnlineProject=async()=>{};export const updateSavedClientName=async()=>{};export const updateSavedIndoorSales=async()=>{};`);
  writeFileSync(resolve(output, 'online-store.ts'), `export const activeFieldUser=()=> '${actorId}';export const readFieldState=async()=>null;export const updateFieldState=async()=>null;`);
  writeFileSync(resolve(output, 'online-link.tsx'), `import React from'react';export default function Link({href,children,prefetch,scroll,replace,...props}:React.AnchorHTMLAttributes<HTMLAnchorElement>&{href:string;prefetch?:boolean;scroll?:boolean;replace?:boolean}){return <a {...props} href={href}>{children}</a>;}`);
  writeFileSync(resolve(output, 'online-blank.tsx'), `export const ProjectFollowUps=()=>null;export const FollowUpPrintButton=()=>null;export const FollowUpHistoryTable=()=>null;`);
  writeFileSync(resolve(output, 'online-entry.tsx'), `
    import React,{useEffect,useLayoutEffect,useState}from'react';import{createRoot}from'react-dom/client';
    import{I18nProvider}from'@/components/i18n/I18nProvider';import{ProjectWorkspace}from'@/components/workflow/ProjectWorkspace';import{CompanyDashboard}from'@/components/workflow/CompanyDashboard';import{OperationsWorkspace}from'@/components/workflow/OperationsWorkspace';
    import{installNavigationHistory,setNavigationUser,completeNavigation,getNavigationRevision,subscribeNavigation}from'@/lib/navigation/historyState';import{useNavigationState}from'@/components/navigation/useNavigationState';
    const params=new URLSearchParams(location.search);const initialRole=params.get('qaRole')||sessionStorage.getItem('qa-navigation-role')||'Admin';sessionStorage.setItem('qa-navigation-role',initialRole);installNavigationHistory();setNavigationUser('fixture-'+initialRole);
    document.addEventListener('click',event=>{const target=(event.target as HTMLElement).closest('a[data-testid="query-link"]');if(!target)return;event.preventDefault();history.pushState({...history.state},'',target.getAttribute('href')!);window.dispatchEvent(new Event('qa-route'));});
    function SafeList(){const[q,setQ]=useNavigationState('qa.search','');const[category,setCategory]=useNavigationState('qa.category','all');const[page,setPage]=useNavigationState('qa.page',1);const[ready,setReady]=useState(false);useEffect(()=>{const timer=setTimeout(()=>setReady(true),300);return()=>clearTimeout(timer);},[]);return <main style={{padding:24}}><h1>Records list</h1><label>Find records<input aria-label="Find records" value={q} onChange={e=>setQ(e.target.value)}/></label><label>Category<select aria-label="Category" value={category} onChange={e=>setCategory(e.target.value)}><option value="all">All</option><option value="active">Active</option></select></label><button onClick={()=>setPage(p=>p+1)}>Next records page</button><p data-testid="records-page">Page {page}</p>{ready&&<><div style={{height:1300}}/><a data-testid="record-detail" href="/qa/history-detail">Open record</a><div style={{height:1800}}/></>}</main>;}
    function App(){const[route,setRoute]=useState(location.pathname+location.search+location.hash);const[role,setRole]=useState(initialRole);useEffect(()=>{const changed=()=>setRoute(location.pathname+location.search+location.hash);window.addEventListener('popstate',changed);window.addEventListener('hashchange',changed);window.addEventListener('qa-route',changed);return()=>{window.removeEventListener('popstate',changed);window.removeEventListener('hashchange',changed);window.removeEventListener('qa-route',changed);};},[]);useLayoutEffect(()=>completeNavigation(location.pathname),[route]);const path=location.pathname;return <I18nProvider><header><span data-testid="role">{role}</span><button onClick={()=>{setNavigationUser('fixture-switched');setRole('Switched account');}}>Switch account</button><button onClick={()=>{history.pushState({...history.state},'',location.href);window.dispatchEvent(new Event('qa-route'));}}>Fresh same URL</button><a data-testid="query-link" href="/qa/history-list?view=second#section">Change query and hash</a></header><div onClickCapture={event=>{const target=(event.target as HTMLElement).closest('a[href]');if(!target||target.hasAttribute('data-hard'))return;const href=target.getAttribute('href');if(!href?.startsWith('/'))return;event.preventDefault();history.pushState({...history.state,__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{fixture:'online-tree'}},'',href);window.scrollTo(0,0);window.dispatchEvent(new Event('qa-route'));}}><div key={route}>{path==='/projects'?<ProjectWorkspace/>:path==='/dashboard'?<CompanyDashboard role={role as never}/>:path==='/operations'?<OperationsWorkspace canViewDocuments/>:path==='/qa/history-list'?<SafeList/>:<main style={{minHeight:2800,padding:24}}><h1>Project detail</h1><p>{path}</p><a href="/qa/history-list" data-hard>Open records with document navigation</a></main>}</div></div></I18nProvider>;}
    function Commit(){const revision=React.useSyncExternalStore(subscribeNavigation,getNavigationRevision,()=>0);useEffect(()=>completeNavigation(location.pathname),[revision]);return null;}
    createRoot(document.getElementById('root')!).render(<><Commit/><App/></>);
  `);
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: { 'online-navigation': resolve(output, 'online-entry.tsx') }, output: { path: output, filename: '[name].bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: {
      'next/link': resolve(output, 'online-link.tsx'), '@/lib/offline/client': resolve(output, 'online-transport.ts'), '@/lib/offline/device': resolve(output, 'online-transport.ts'),
      '@/lib/offline/store': resolve(output, 'online-store.ts'), './ProjectFollowUps': resolve(output, 'online-blank.tsx'), '@': resolve('src'),
    } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

async function device(page: Page, role = 'Sales Manager', locale = 'en') {
  const errors: string[] = [], unexpected: string[] = [];
  await page.addInitScript(value => {
    localStorage.setItem('alumex_locale', value);
    history.replaceState({ ...history.state, __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { fixture: 'tree' }, otherFixture: 'retained' }, '', location.href);
  }, locale);
  await page.context().route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (request.resourceType() === 'document' && url.pathname === '/offline') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div><script src="/qa/device-navigation.bundle.js"></script></body></html>` });
    if (request.resourceType() === 'document' && url.pathname === '/projects') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><h1>Projects in another tab</h1></body></html>' });
    if (url.pathname === '/qa/device-navigation.bundle.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'device-navigation.bundle.js')) });
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD'].includes(request.method())) { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unexpected business request' } }); }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`/offline?path=%2Fdashboard&qaRole=${encodeURIComponent(role)}`);
  await expect(page.getByRole('heading', { name: role === 'Outdoor Sales' ? 'Device assignments' : 'Device dashboard', exact: true })).toBeVisible();
  return { errors, unexpected };
}

for (const role of ['Sales Manager', 'Outdoor Sales']) test(`${role}: device browser Back and Forward restore route, scroll and Next history metadata`, async ({ page }) => {
  const f = await device(page, role);
  const initial = page.url();
  const historyBefore = await page.evaluate(() => history.length);
  const open = page.locator('[data-nav="project"]');
  await open.scrollIntoViewIfNeeded();
  const sourceScroll = await page.evaluate(() => scrollY);
  expect(sourceScroll).toBeGreaterThan(100);
  await open.click();
  await expect(page.getByRole('heading', { name: 'Device project measurements', exact: true })).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyBefore + 1);
  expect(await page.evaluate(() => history.state.otherFixture)).toBe('retained');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.evaluate(() => scrollTo(0, 600));
  await page.goBack();
  await expect(page).toHaveURL(initial);
  await expect(page.getByRole('heading', { name: role === 'Outdoor Sales' ? 'Device assignments' : 'Device dashboard', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(sourceScroll, 0);
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Device project measurements', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(600);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('device route selection deduplicates current route and preserves real hash history', async ({ page }) => {
  const f = await device(page);
  const length = await page.evaluate(() => history.length);
  await page.locator('[data-nav="dashboard"]').click();
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.locator('[data-nav="history"]').click();
  await expect(page.getByRole('heading', { name: 'Device projects', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#project-${projectId}$`));
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Device dashboard', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`#project-${projectId}$`));
  await expect(page.getByRole('heading', { name: 'Device projects', exact: true })).toBeVisible();
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('device new registration records its own entry and target links keep normal browser behavior', async ({ page }) => {
  const f = await device(page);
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Device new project', exact: true })).toBeVisible();
  const before = page.url();
  await page.getByRole('button', { name: 'Finish registration', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/offline\\?project=${projectId}$`));
  await expect(page.getByRole('heading', { name: 'Device project measurements', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(before);
  await expect(page.getByRole('heading', { name: 'Device new project', exact: true })).toBeVisible();
  const current = page.url(), historyBefore = await page.evaluate(() => history.length);
  const popupPromise = page.waitForEvent('popup');
  await page.locator('[data-nav="new-tab"]').click();
  const popup = await popupPromise;
  await expect(popup.getByRole('heading', { name: 'Projects in another tab', exact: true })).toBeVisible();
  await popup.close();
  expect(page.url()).toBe(current);
  expect(await page.evaluate(() => history.length)).toBe(historyBefore);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('device history retains role boundaries and unsupported screens offer their exact online destination', async ({ page }) => {
  const f = await device(page, 'Outdoor Sales');
  await page.evaluate(id => { history.pushState({ ...history.state }, '', `/offline?path=${encodeURIComponent('/quotation/' + id)}&qaRole=Outdoor%20Sales`); window.dispatchEvent(new PopStateEvent('popstate', { state: history.state })); }, projectId);
  await expect(page.getByRole('heading', { name: 'Device quotation', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Device assignments', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Device quotation', exact: true })).toHaveCount(0);
  await page.goto('/offline?path=%2Foperations&qaRole=Sales%20Manager');
  await expect(page.locator('a[href="/operations?__alumex_online=1"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Device new project', exact: true })).toHaveCount(0);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

async function online(page: Page, role: string, path: string) {
  const errors: string[] = [], unexpected: string[] = [], reads: string[] = [];
  const styles = [...(await (await page.request.get('/login')).text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const projects = Array.from({ length: 50 }, (_, index) => ({
    id: `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`, client_id: `client-${index}`, client_name: 'Navigation client',
    project_name: `Navigation project ${index + 1}`, project_number: `PRJ-NAV-${index + 1}`, branch: 'Karkh',
    address: 'Navigation fixture site', phone: '07700000000', structure_readiness: 'ready', sales_status: 'quotation_in_progress',
    created_at: '2026-12-03T08:00:00Z', updated_at: '2026-12-03T08:00:00Z', created_by: actorId, registeredBy: 'Fixture employee',
    original_creator_role: 'Indoor Sales', next_follow_up_at: null, project_notes: null, assigned_outdoor_sales_id: null,
  }));
  await page.addInitScript(() => {
    localStorage.setItem('alumex_locale', 'en');
    history.replaceState({ ...history.state, __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { fixture: 'tree' }, otherFixture: 'retained' }, '', location.href);
  });
  await page.context().route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (!['GET', 'HEAD'].includes(request.method())) { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unexpected business write' } }); }
    if (request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body style="margin:0"><div id="root"></div><script src="/qa/online-navigation.bundle.js"></script></body></html>` });
    if (url.pathname === '/qa/online-navigation.bundle.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'online-navigation.bundle.js')) });
    if (url.pathname === '/api/workspace') {
      reads.push(url.search);
      // Exercise restoration while authorized list data is still loading.
      await new Promise(accept => setTimeout(accept, 200));
      const pageNumber = Number(url.searchParams.get('page') ?? 1), pageSize = Number(url.searchParams.get('pageSize') ?? 25);
      const rows = url.searchParams.get('order') === 'oldest' ? [...projects].reverse() : projects;
      return route.fulfill({ json: { actor: { id: actorId, name: 'Fixture employee', role, branch: 'Karkh' }, projects: url.searchParams.get('view') === 'projects' ? rows.slice((pageNumber - 1) * pageSize, pageNumber * pageSize) : rows,
        indoorSales: [], outdoorSales: [], outdoorOptions: [], pagination: { page: pageNumber, pageSize, total: rows.length, totalProjects: rows.length, totalPages: 2 } } });
    }
    if (url.pathname === '/api/dashboard') {
      await new Promise(accept => setTimeout(accept, 200));
      return route.fulfill({ json: { projects } });
    }
    if (url.pathname === '/api/operations') {
      await new Promise(accept => setTimeout(accept, 200));
      return route.fulfill({ json: { canAccept: false, projects: [{ ...projects[0], client: { name: 'Fixture client', mobile: '07700000000' },
        handoff: { stage: 'signed', revision: 1, signed_at: '2026-12-03T08:00:00Z' },
        openings: Array.from({ length: 30 }, (_, index) => ({ id: String(index), floor: 'Ground', room: 'Room', width: 100, height: 150, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' })) }] } });
    }
    if (url.pathname === '/api/shared-quotations') return route.fulfill({ json: { projects: [] } });
    if (url.pathname.startsWith('/api/')) { unexpected.push(`GET ${url.pathname}`); return route.fulfill({ status: 404, json: { error: 'Unexpected business read' } }); }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${path}${path.includes('?') ? '&' : '?'}qaRole=${encodeURIComponent(role)}`);
  await expect(page.getByTestId('role')).toHaveText(role);
  return { errors, unexpected, reads };
}

for (const role of ['Admin', 'Indoor Sales']) test(`${role}: Projects Back restores search, date order, page and scroll after loading`, async ({ page }) => {
  const f = await online(page, role, '/projects');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  const startLength = await page.evaluate(() => history.length);
  await page.locator('input[type="search"]').fill('Navigation');
  await expect.poll(() => f.reads.some(value => value.includes('q=Navigation'))).toBe(true);
  await page.getByRole('combobox', { name: 'Registration date order', exact: true }).selectOption('oldest');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(startLength);
  const link = page.getByRole('link', { name: 'Open project →', exact: true }).first();
  await link.scrollIntoViewIfNeeded();
  const prior = page.url(), position = await page.evaluate(() => scrollY);
  await link.click(); await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(prior);
  await expect(page.locator('input[type="search"]')).toHaveValue('Navigation');
  await expect(page.getByRole('combobox', { name: 'Registration date order', exact: true })).toHaveValue('oldest');
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(position, 0);
  await page.goForward(); await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('Branch Manager dashboard Back restores its search, page and original list position', async ({ page }) => {
  const f = await online(page, 'Branch Manager', '/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Navigation project 1', exact: true })).toBeVisible();
  await page.locator('input[type="search"]').fill('Navigation');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  const project = page.getByRole('link', { name: 'Navigation project 26', exact: true });
  await project.scrollIntoViewIfNeeded(); const position = await page.evaluate(() => scrollY);
  await project.click(); await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.locator('input[type="search"]')).toHaveValue('Navigation');
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(position, 0);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('Operations Back preserves expanded project openings when returning from a signed contract', async ({ page }) => {
  const f = await online(page, 'Operation', '/operations');
  await expect(page.getByRole('heading', { name: 'Operations', exact: true })).toBeVisible();
  await page.locator('details > summary').click();
  await expect(page.locator('details')).toHaveAttribute('open', '');
  const contract = page.getByRole('link', { name: 'View signed contract →', exact: true });
  await contract.scrollIntoViewIfNeeded(); const position = await page.evaluate(() => scrollY);
  await contract.click(); await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.locator('details')).toHaveAttribute('open', '');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(position, 0);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const role of ['HR', 'Sales Director']) test(`${role}: same URL entries, query/hash traversal and account switches keep independent view state`, async ({ page }) => {
  const f = await online(page, role, '/qa/history-list');
  const search = page.getByRole('textbox', { name: 'Find records', exact: true });
  await search.fill('First entry');
  await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('active');
  await page.getByRole('button', { name: 'Next records page', exact: true }).click();
  await page.getByRole('button', { name: 'Fresh same URL', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('records-page')).toHaveText('Page 1');
  await search.fill('Second entry');
  await page.goBack(); await expect(search).toHaveValue('First entry');
  await expect(page.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue('active');
  await expect(page.getByTestId('records-page')).toHaveText('Page 2');
  await page.goForward(); await expect(search).toHaveValue('Second entry');
  await page.getByTestId('query-link').click();
  await expect(page).toHaveURL(/view=second#section$/);
  await expect(search).toHaveValue('');
  await search.fill('Query entry');
  await page.goBack(); await expect(search).toHaveValue('Second entry');
  await page.goForward(); await expect(search).toHaveValue('Query entry');
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('records-page')).toHaveText('Page 1');
  await page.goBack(); await expect(search).toHaveValue('');
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('HR navigation restores delayed list height and an immediate departing scroll on Forward', async ({ page }) => {
  const f = await online(page, 'HR', '/qa/history-list');
  await page.getByRole('textbox', { name: 'Find records', exact: true }).fill('Retained records');
  const link = page.getByTestId('record-detail');
  await link.scrollIntoViewIfNeeded(); const position = await page.evaluate(() => scrollY);
  await link.click(); await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  await page.evaluate(() => scrollTo(0, 600));
  await page.goBack();
  await expect(page.getByRole('textbox', { name: 'Find records', exact: true })).toHaveValue('Retained records');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(position, 0);
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(600);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('HR document navigation and browser Back retain entry filters and prior document position', async ({ page }) => {
  const f = await online(page, 'HR', '/qa/history-list');
  await page.getByRole('textbox', { name: 'Find records', exact: true }).fill('Document history');
  await page.getByTestId('record-detail').click();
  await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  await page.locator('[data-hard]').scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollTo(0, 600));
  await page.locator('[data-hard]').evaluate(node => (node as HTMLAnchorElement).click());
  await expect(page.getByRole('heading', { name: 'Records list', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Project detail', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(600);
  await page.goBack();
  await expect(page.getByRole('textbox', { name: 'Find records', exact: true })).toHaveValue('Document history');
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});
