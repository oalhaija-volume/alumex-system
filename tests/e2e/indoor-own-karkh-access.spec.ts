import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';

// Every browser request is fulfilled using synthetic fixtures or repository
// files. No development server, authenticated session, or database is used.
const origin = 'http://localhost:3003';
const output = resolve(`.next/cache/qa-indoor-own-karkh-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherRasafaId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const karkhEmployeeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const ownKarkhId = '11111111-1111-4111-8111-111111111111';
const otherKarkhId = '22222222-2222-4222-8222-222222222222';
const rasafaId = '33333333-3333-4333-8333-333333333333';
const savedProjectId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const dictionaries = { en, ar };

test.beforeAll(async () => {
 mkdirSync(output, { recursive: true });
 writeFileSync(resolve(output, 'transport.ts'), "export const fieldFetch=(url:string,init?:RequestInit)=>fetch(url,init);export const isFieldOnline=()=>true;export const isDeviceWorkspace=()=>false;export const prepareOffline=async()=>null;");
 writeFileSync(resolve(output, 'map.tsx'), "import React from 'react';export function ProjectLocationPicker({onChange,onSearchSelect}:{onChange:(value:{latitude:number;longitude:number})=>void;onSearchSelect:(address:string)=>void}){return <button type='button' onClick={()=>{onChange({latitude:33.3,longitude:44.4});onSearchSelect('Synthetic project location');}}>Set fixture location</button>;}");
 writeFileSync(resolve(output, 'entry.tsx'), `import React,{useState} from 'react';
import{createRoot}from'react-dom/client';
import{I18nProvider}from'@/components/i18n/I18nProvider';
import{OutdoorIntake}from'@/components/intake/OutdoorIntake';
import{FollowUpFields,followUpFormValues}from'@/components/workflow/FollowUpFields';
import{visibleFieldState}from'@/lib/offline/projectAccess';
import type{FieldActor,FieldProject,FieldState}from'@/lib/offline/types';
const shared={project_number:'PRJ-SCOPED-FIXTURE',address:'Synthetic address',phone:'07000000000',structure_readiness:'not_ready',sales_status:'new_lead',next_follow_up_at:null,project_notes:null,created_at:'2026-12-14T08:00:00Z',registeredBy:'Synthetic employee',updated_at:'2026-12-14T08:00:00Z'};
const ownKarkh:FieldProject={...shared,id:'${ownKarkhId}',project_name:'Own Karkh fixture',branch:'Karkh',created_by:'${actorId}'};
const otherKarkh:FieldProject={...shared,id:'${otherKarkhId}',project_name:'Other Karkh fixture',branch:'Karkh',created_by:'${karkhEmployeeId}'};
const rasafa:FieldProject={...shared,id:'${rasafaId}',project_name:'Other Rasafa fixture',branch:'Rasafa',created_by:'${otherRasafaId}'};
function Harness(){
 const params=new URLSearchParams(location.search);
 const[actor,setActor]=useState<FieldActor>({id:'${actorId}',name:'Scoped Rasafa fixture',role:'Indoor Sales',branch:'Rasafa',indoorOwnKarkhProjects:params.get('granted')==='1'});
 const[registered,setRegistered]=useState(''),[followUpSaved,setFollowUpSaved]=useState('');
 (window as unknown as{updateOwnKarkhEmployee:(granted:boolean,id?:string)=>void}).updateOwnKarkhEmployee=(granted,id)=>setActor(current=>({...current,indoorOwnKarkhProjects:granted,...(id?{id,name:'Fresh Rasafa fixture'}:{})}));
 const indoorSales=[{id:actor.id,name:actor.name,role:actor.role,branch:actor.branch,indoorOwnKarkhProjects:actor.indoorOwnKarkhProjects},{id:'${otherRasafaId}',name:'Other Rasafa employee',role:'Indoor Sales',branch:'Rasafa'},{id:'${karkhEmployeeId}',name:'Karkh employee',role:'Indoor Sales',branch:'Karkh'}];
 const state:FieldState={actor,indoorSales,projects:[ownKarkh,otherKarkh,rasafa,{...rasafa,id:'44444444-4444-4444-8444-444444444444',project_name:'Own Rasafa fixture',created_by:'${actorId}'},{...rasafa,id:'55555555-5555-4555-8555-555555555555',project_name:'Governorates fixture',branch:'Governorates'},{...rasafa,id:'66666666-6666-4666-8666-666666666666',project_name:'Najaf fixture',branch:'Najaf'}],openings:[],queue:[],syncedAt:null};
 if(params.get('view')!=='follow-up')return <><OutdoorIntake initialEmployeeState={{actor,outdoorSales:[]}} onRegistered={setRegistered}/><output data-registration-result>{registered}</output></>;
 const visible=visibleFieldState(state);
 return <main className='mx-auto max-w-3xl space-y-5 p-4'><ul aria-label='Visible fixture projects'>{visible.projects.map(project=><li key={project.id} data-visible-project={project.id}>{project.project_name}</li>)}</ul>{[['Own Karkh follow-up',ownKarkh],['Other Karkh follow-up',otherKarkh],['Rasafa follow-up',rasafa]].map(([title,project])=><section key={String(title)} aria-label={String(title)} className='rounded-lg border border-slate-200 bg-white p-4'><form onSubmit={event=>{event.preventDefault();const payload=followUpFormValues(event.currentTarget);fetch('/api/workspace',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:(project as FieldProject).id,action:'follow-up',...payload})}).then(response=>{if(!response.ok)throw new Error('Synthetic follow-up save failed');setFollowUpSaved((project as FieldProject).id);});}}><FollowUpFields project={project as FieldProject} actor={actor} indoorSales={indoorSales}/><button type='submit' className='mt-4 min-h-11 rounded-md bg-blue-600 px-4 text-white'>Save fixture follow-up</button></form></section>)}<output data-follow-up-result>{followUpSaved}</output></main>;
}
createRoot(document.getElementById('root')!).render(<I18nProvider><Harness/></I18nProvider>);`);
 writeFileSync(resolve(output, 'typescript-loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
 const require = createRequire(resolve('package.json'));
 const { webpack } = require('next/dist/compiled/webpack/webpack');
 type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
 await new Promise<void>((accept, reject) => webpack({
  mode: 'production', target: 'web', context: process.cwd(), devtool: false,
  entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@/lib/offline/client': resolve(output, 'transport.ts'), '@/components/projects/ProjectLocationPicker': resolve(output, 'map.tsx'), '@': resolve('src') } },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }] },
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
  optimization: { minimize: false }, performance: { hints: false },
 }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

type NetworkEvidence = { posts: Record<string, unknown>[]; followUps: Record<string, unknown>[]; errors: string[]; unexpected: string[] };
async function prepare(page: Page, context: BrowserContext, locale: 'en' | 'ar', granted: boolean, view = 'intake'): Promise<NetworkEvidence> {
 const evidence: NetworkEvidence = { posts: [], followUps: [], errors: [], unexpected: [] };
 const cssDirectory = resolve('.next/static/chunks');
 const cssFiles = readdirSync(cssDirectory).filter(path => path.endsWith('.css'));
 assert(cssFiles.length > 0, 'Locally compiled application CSS is required.');
 const styles = cssFiles.map(path => `<link rel="stylesheet" href="/_next/static/chunks/${path}">`).join('');
 const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/indoor-own-karkh.js"></script></body></html>`;
 await page.clock.setFixedTime(new Date('2026-12-14T09:00:00Z'));
 await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
 await context.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== origin) { evidence.unexpected.push(request.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
  if (url.pathname === '/api/sales-intake' && request.method() === 'POST') {
   evidence.posts.push(request.postDataJSON() as Record<string, unknown>);
   return route.fulfill({ status: 201, json: { projectId: savedProjectId, pending: false } });
  }
  if (url.pathname === '/api/workspace' && request.method() === 'PATCH') {
   evidence.followUps.push(request.postDataJSON() as Record<string, unknown>);
   return route.fulfill({ json: { ok: true } });
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { evidence.unexpected.push(request.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected write blocked' } }); }
  if (url.pathname === '/qa/indoor-own-karkh' && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
  if (url.pathname === '/qa/indoor-own-karkh.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
  if (url.pathname.startsWith('/_next/static/')) {
   const path = resolve('.next/static', url.pathname.slice('/_next/static/'.length));
   if (path.startsWith(resolve('.next/static') + '/') && existsSync(path)) return route.fulfill({ path });
  }
  if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
  evidence.unexpected.push(request.method() + ' ' + url.pathname);
  return route.fulfill({ status: 404, body: 'Unmocked request blocked' });
 });
 page.on('pageerror', error => evidence.errors.push(error.message));
 page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
 await page.goto(`/qa/indoor-own-karkh?granted=${granted ? '1' : '0'}&view=${view}`);
 await expect(page.locator('html')).toHaveAttribute('lang', locale);
 return evidence;
}

async function branchValues(page: Page) {
 return page.locator('input[name="projectBranch"]').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
}
async function finish(page: Page, evidence: NetworkEvidence, screenshot: string) {
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 await page.screenshot({ path: test.info().outputPath(screenshot), fullPage: true });
 await test.info().attach('mocked-network', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
 expect(evidence.unexpected).toEqual([]); expect(evidence.errors).toEqual([]);
}

for (const locale of ['en', 'ar'] as const) {
 test(`${locale}: granted Rasafa employee creates Karkh and fresh revocation removes that choice`, async ({ page, context }) => {
  const dictionary = dictionaries[locale];
  const evidence = await prepare(page, context, locale, true);
  await expect(page.getByRole('heading', { name: dictionary.registration.title, exact: true })).toBeVisible();
  expect(await branchValues(page)).toEqual(['Rasafa', 'Karkh']);
  const karkh = page.locator('input[name="projectBranch"][value="Karkh"]');
  await karkh.check();
  await page.clock.setFixedTime(new Date('2026-12-16T09:00:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(karkh).toBeChecked();
  await page.getByRole('textbox', { name: dictionary.mobileIntake.name, exact: true }).fill('Synthetic own Karkh project');
  await page.getByRole('textbox', { name: dictionary.mobileIntake.phone, exact: true }).fill('07000000000');
  await page.getByRole('button', { name: 'Set fixture location', exact: true }).click();
  await page.locator('input[name="readiness"][value="ready"]').check();
  await page.locator('#outdoor-assignee').selectOption(actorId);
  await page.screenshot({ path: test.info().outputPath('granted-karkh-registration.png'), fullPage: true });
  await page.getByRole('button', { name: dictionary.registration.continue, exact: true }).click();
  await expect(page.locator('[data-registration-result]')).toHaveText(savedProjectId);
  expect(evidence.posts).toHaveLength(1);
  expect(evidence.posts[0]).toMatchObject({ registrationActorId: actorId, registrationMode: 'simple', project: { branch: 'Karkh', assignedOutdoorSalesId: actorId, structureReadiness: 'ready' } });
  expect(evidence.posts[0]).not.toHaveProperty('indoorOwnKarkhProjects');
  await page.evaluate(() => (window as unknown as { updateOwnKarkhEmployee: (granted: boolean) => void }).updateOwnKarkhEmployee(false));
  await expect.poll(() => branchValues(page)).toEqual(['Rasafa']);
  await expect(page.locator('input[name="projectBranch"][value="Rasafa"]')).toBeChecked();
  await finish(page, evidence, 'revoked-rasafa-registration.png');
 });

 test(`${locale}: own Karkh follow-ups and every Rasafa project remain available without other Karkh access`, async ({ page, context }) => {
  const evidence = await prepare(page, context, locale, true, 'follow-up');
  const terms = dictionaries[locale].terms as Record<string, string>;
  const term = (value: string) => terms[value] ?? value;
  const own = page.getByRole('region', { name: 'Own Karkh follow-up', exact: true });
  const other = page.getByRole('region', { name: 'Other Karkh follow-up', exact: true });
  const rasafa = page.getByRole('region', { name: 'Rasafa follow-up', exact: true });
  const ownerName = term('Responsible Indoor Sales');
  expect(await own.getByRole('combobox', { name: ownerName, exact: true }).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))).toEqual(['', actorId, karkhEmployeeId]);
  expect(await other.getByRole('combobox', { name: ownerName, exact: true }).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))).toEqual(['', karkhEmployeeId]);
  expect(await rasafa.getByRole('combobox', { name: ownerName, exact: true }).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))).toEqual(['', actorId, otherRasafaId]);
  expect(await page.locator('[data-visible-project]').evaluateAll(rows => rows.map(row => row.getAttribute('data-visible-project')))).toEqual([ownKarkhId, rasafaId, '44444444-4444-4444-8444-444444444444']);
  await expect(page.locator(`[data-visible-project="${otherKarkhId}"]`)).toHaveCount(0);
  await own.getByRole('combobox', { name: term('Follow-up type'), exact: true }).selectOption('call');
  await own.getByRole('combobox', { name: ownerName, exact: true }).selectOption(actorId);
  await own.locator('input[name="nextFollowUp"]').fill('2026-12-17T12:00');
  await own.getByRole('textbox', { name: term('Follow-up note'), exact: true }).fill('Synthetic own Karkh follow-up');
  await own.getByRole('button', { name: 'Save fixture follow-up', exact: true }).click();
  await expect(page.locator('[data-follow-up-result]')).toHaveText(ownKarkhId);
  expect(evidence.followUps).toHaveLength(1);
  expect(evidence.followUps[0]).toMatchObject({ projectId: ownKarkhId, action: 'follow-up', followUpOwnerId: actorId, followUpType: 'call', note: 'Synthetic own Karkh follow-up' });
  await finish(page, evidence, 'scoped-karkh-and-rasafa-follow-ups.png');
 });

 test(`${locale}: ordinary Rasafa and fresh ungranted account props have only Rasafa scope`, async ({ page, context }) => {
  const evidence = await prepare(page, context, locale, false);
  await expect.poll(() => branchValues(page)).toEqual(['Rasafa']);
  await expect(page.locator('input[name="projectBranch"][value="Rasafa"]')).toBeChecked();
  await expect(page.locator('input[name="projectBranch"][value="Karkh"]')).toHaveCount(0);
  await page.evaluate(id => (window as unknown as { updateOwnKarkhEmployee: (granted: boolean, id: string) => void }).updateOwnKarkhEmployee(false, id), otherRasafaId);
  await expect(page.locator(`#outdoor-assignee option[value="${actorId}"]`)).toHaveCount(0);
  await expect(page.locator(`#outdoor-assignee option[value="${otherRasafaId}"]`)).toHaveCount(1);
  expect(await branchValues(page)).toEqual(['Rasafa']);
  expect(evidence.posts).toEqual([]); expect(evidence.followUps).toEqual([]);
  await finish(page, evidence, 'ordinary-rasafa-only.png');
 });
}
