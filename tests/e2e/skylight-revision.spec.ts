import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { messagesByLocale } from '../../src/lib/i18n';
import { localizedMoney, translateTerm } from '../../src/lib/i18nFormatting';
import { buildSkylightRemovalContract } from '../../src/lib/contracts/skylightRemoval';
import type { ContractDocumentRevision } from '../../src/lib/contracts/documentRevisions';
import type { ContractSnapshot, SalesFlow } from '../../src/lib/workflow/types';
import type { QuoteSnapshot } from '../../src/lib/workflow/pricing';

// Browser connector unavailable. Real components use fixture APIs on port 3003 only.
const output=resolve(`.next/cache/skylight-revision-${Date.now()}-${process.pid}`);
const localHeadless=resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({serviceWorkers:'block',video:'off',launchOptions:{executablePath:existsSync(localHeadless)?localHeadless:undefined}});
const projectId='11111111-1111-4111-8111-111111111111';
const actor={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',name:'Indoor fixture employee',role:'Indoor Sales',branch:'Karkh'};
const timestamp='2026-12-06T08:00:00Z';
const project={id:projectId,project_name:'Signed skylight revision fixture',project_number:'PRJ-SKY-REV',address:'Baghdad',branch:'Karkh',sales_status:'transferred_to_operations',created_by:actor.id,registeredBy:actor.name,created_at:timestamp,updated_at:timestamp};
const initial:QuoteSnapshot={lines:[['Window',500000],['Skylight',300000],['Skylight',400000]].map(([type,amount],index)=>({opening:{id:`33333333-3333-4333-8333-33333333333${index}`,floor:'GF',room:'Office',width:100+index*20,height:100,quantity:1,opening_type:String(type),opening_direction:'Hinged'},system:{id:`system-${index}`,name:String(type),unit:'item',rate:Number(amount),quantity:1,total:Number(amount)},glass:null,extras:[],area:1,total:Number(amount)})),additionalItems:[{id:'diecut',name:'Diecut',unit:'item',rate:150000,quantity:1,total:150000}],total:1350000,currency:'IQD',version:3,createdAt:timestamp,preparedBy:actor.id};
const original:ContractSnapshot={number:'CT-SIGNED',createdAt:timestamp,createdBy:actor.id,quotation:initial,client:{name:'Signed client',mobile:'07000000000',client_type:'individual'},project:{name:project.project_name,number:project.project_number,address:project.address,branch:'Karkh'},terms:[{title:'Delivery',text:'45 working days'}]};
const originalFlow:SalesFlow={project_id:projectId,revision:17,stage:'operations',quotation:initial,contract:original,signed_at:timestamp,evidence:{method:'hard_copy',signer:'Original client'},accepted_at:timestamp,accepted_by:actor.id};
let bundle='',stylesheet='';

test.beforeAll(async ({ request }) => {
  test.setTimeout(60000);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';import {ContractWorkspace} from '@/components/workflow/ContractWorkspace';import {ProjectDocuments} from '@/components/workflow/ProjectOverviewDocuments';createRoot(document.getElementById('root')!).render(<I18nProvider>{window.location.pathname.startsWith('/qa/overview/')?<ProjectDocuments data={JSON.parse(document.getElementById('overview-data')!.textContent!)} kind="quotation" onRevisionUpdated={()=>{}}/>:window.location.pathname.startsWith('/contract/')?<ContractWorkspace projectId="${projectId}"/>:<QuotationWorkspace projectId="${projectId}"/>}</I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(resolve(output, 'css-loader.cjs'), `const postcss=require('postcss'),crypto=require('node:crypto');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async(),prefix='qa_diecut_'+crypto.createHash('sha256').update(this.resourcePath).digest('hex').slice(0,8)+'_';postcss([local(),scope({generateScopedName:name=>prefix+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'skylight-revision.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'skylight-revision.js'), 'utf8');
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  const links = [...(await login.text()).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1].replaceAll('&amp;', '&'));
  expect(links.length).toBeGreaterThan(0);
  stylesheet = (await Promise.all(links.map(async link => { const response = await request.get(link); expect(response.status()).toBe(200); return response.text(); }))).join('\n');
});

for(const locale of ['en','ar'] as const) test(`${locale}: Indoor Sales removes saved Skylights from an Operations project through fresh approved and signed revisions`,async({page},testInfo)=>{
 test.setTimeout(60000);
 const term=(value:string,replacements?:Record<string,string|number>)=>translateTerm(locale,value,replacements);
 const revisions:ContractDocumentRevision[]=[],posts:Record<string,unknown>[]=[],errors:string[]=[],unexpected:string[]=[];
 const liveClient={...original.client,name:'Current renamed client'};
 const liveProject={...project,project_name:'Current renamed project',project_number:'PRJ-LIVE-RENAMED'};
 const before=structuredClone(originalFlow);
 page.on('pageerror',error=>errors.push(error.message));
 page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
 await page.addInitScript(value=>localStorage.setItem('alumex_locale',value),locale);
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  if(url.origin!=='http://localhost:3003'){unexpected.push(`${request.method()} ${url.origin}`);return route.abort('blockedbyclient');}
  if([`/quotation/${projectId}`,`/contract/${projectId}`,`/qa/overview/${projectId}`].includes(path)&&request.resourceType()==='document')return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="${locale}" dir="${locale==='ar'?'rtl':'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${messagesByLocale[locale].app.title}</title><style>${stylesheet}</style></head><body><div id="root"></div><script type="application/json" id="overview-data">${JSON.stringify({actor,project:liveProject,client:liveClient,flow:originalFlow,history:[],documentRevisions:revisions})}</script><script src="/qa/skylight-revision.js"></script></body></html>`});
  if(path==='/qa/skylight-revision.js')return route.fulfill({contentType:'text/javascript',body:bundle});
  if(path===`/api/projects/${projectId}/contract-revisions`&&request.method()==='POST'){
   try{
    const body=request.postDataJSON();posts.push(structuredClone(body));
    if(body.action==='remove-skylights'){
     assert.equal(body.sourceRevision,17);assert.equal(revisions.some(row=>!row.superseded_at&&row.status!=='signed'),false);
     const source=revisions.find(row=>row.status==='signed');
     assert.equal(body.sourceDocumentId,source?.id??null);
     const index=revisions.length+1,contract=buildSkylightRemovalContract(source?.contract??original,body.removedOpeningIds,actor.id,timestamp,`${original.number}-R${index}`);
     const row:ContractDocumentRevision={id:`44444444-4444-4444-8444-44444444444${index}`,project_id:projectId,document_revision:index,source_workflow_revision:17,source_signed_at:timestamp,format_version:'billable-opening-schedule-v1',revision_reason:'skylight_removal',superseded_at:null,status:'pending_approval',revision:1,contract,created_by:actor.id,created_at:timestamp,approved_by:null,approved_at:null,signed_at:null,evidence:null};
     revisions.unshift(row);return route.fulfill({json:{documentRevision:row}});
    }
    const row=revisions.find(row=>row.id===body.id)!;assert.ok(row);assert.equal(body.revision,row.revision);
    if(body.action==='discard-skylight-revision'){assert.notEqual(row.status,'signed');assert.equal(row.revision_reason,'skylight_removal');row.superseded_at=timestamp;}
    else if(body.action==='approve'){assert.equal(row.status,'pending_approval');assert.equal(body.confirmed,true);row.status='approved';row.approved_by=actor.id;row.approved_at=timestamp;}
    else{assert.equal(body.action,'sign');assert.equal(row.status,'approved');assert.deepEqual(body.evidence,{method:'hard_copy',signer:'New revision client',confirmed:true});row.status='signed';row.signed_at=timestamp;row.evidence=body.evidence;}
    row.revision++;return route.fulfill({json:{documentRevision:row}});
   }catch(cause){errors.push((cause as Error).message);return route.fulfill({status:400,json:{error:(cause as Error).message}});}
  }
  if(!['GET','HEAD','OPTIONS'].includes(request.method())){unexpected.push(`${request.method()} ${path}`);return route.fulfill({status:405,json:{error:'Unexpected fixture write blocked'}});}
  if(path===`/api/projects/${projectId}/contract-revisions`)return route.fulfill({json:{documentRevisions:revisions}});
  if(path===`/api/sales-flow/${projectId}`)return route.fulfill({json:{project:liveProject,client:liveClient,catalog:[],openings:initial.lines.map(line=>line.opening),history:[],sizeHistory:[],flow:originalFlow,contractPayment:{status:'confirmed',receipt:{amount:100000,currency:'IQD',confirmedAt:timestamp,contractNumber:original.number}}}});
  if(path.startsWith('/api/measurement-reports/'))return route.fulfill({json:{reports:[]}});
  if(path.startsWith('/api/'))return route.fulfill({json:{actor,projects:[project],indoorSales:[actor],outdoorSales:[],queue:[],openings:[],syncedAt:null}});
  return route.continue();
 });
 await page.goto(`/quotation/${projectId}`);
 const panel=()=>page.getByRole('region',{name:term('Remove skylights through a revision'),exact:true});
 const actions=()=>page.getByRole('region',{name:term('Contract revision review'),exact:true});
 await expect(page.getByRole('button',{name:term('Edit quotation'),exact:true})).toHaveCount(0);
 await panel().getByRole('button',{name:term('Select skylights to remove'),exact:true}).click();
 await expect(panel().getByRole('checkbox')).toHaveCount(2);
 const create=()=>panel().getByRole('button',{name:term('Create skylight removal revision'),exact:true});
 await expect(create()).toBeDisabled();
 await panel().getByRole('checkbox').first().check();
 await expect(panel()).toContainText(localizedMoney(locale,1050000));
 await panel().screenshot({path:testInfo.outputPath(`${locale}-skylight-removal-review.png`)});
 await create().click();
 await expect(page.getByText(term('Draft quotation amendment · Awaiting approval'),{exact:true})).toBeVisible();
 await expect(actions()).toHaveCount(0);
 expect(revisions[0].contract.quotation.lines.map(line=>line.opening.id)).toEqual([initial.lines[0].opening.id,initial.lines[2].opening.id]);
 expect(revisions[0].contract.quotation.additionalItems).toEqual(initial.additionalItems);
 await expect(page.locator('.document-total strong')).toHaveText(localizedMoney(locale,1050000));
 await expect(page.locator('.document-parties')).toContainText('Signed client');
 await expect(page.locator('[data-document-project-name]')).toContainText(project.project_name);
 await expect(page.locator('.document-parties')).not.toContainText(liveClient.name);
 await expect(page.locator('.document-reference dd').first()).toHaveText('QT-PRJ-SKY-REV-R4-A1');
 await expect(panel()).toContainText(term('Complete the existing contract revision before creating another.'));
 await page.getByRole('combobox',{name:term('Quotation version'),exact:true}).selectOption('current');
 await expect(page.locator('.document-total strong')).toHaveText(localizedMoney(locale,1350000));
 await page.getByRole('combobox',{name:term('Quotation version'),exact:true}).selectOption(`document-${revisions[0].id}`);
 await page.getByRole('link',{name:term('Review and sign revised contract'),exact:true}).click();
 await expect(page).toHaveURL(`/contract/${projectId}`);
 await expect(actions()).toContainText(term('Awaiting approval'));
 await expect(actions().getByRole('button',{name:term('Approve revised contract'),exact:true})).toBeDisabled();
 await actions().getByRole('checkbox',{name:term('I confirm the client approved this revised contract.'),exact:true}).check();
 await actions().getByRole('button',{name:term('Approve revised contract'),exact:true}).click();
 await expect(actions()).toContainText(term('Approved · Awaiting signature'));
 await actions().getByRole('button',{name:term('Client signed hard copy'),exact:true}).click();
 await actions().getByRole('textbox',{name:term('Client signer’s full name'),exact:true}).fill('New revision client');
 await actions().getByRole('checkbox',{name:term('I confirm the client has signed the complete printed contract shown above.'),exact:true}).check();
 await actions().getByRole('button',{name:term('Save revised contract signature'),exact:true}).click();
 await expect(actions().getByText(term('Signed'),{exact:true})).toBeVisible();
 await page.goto(`/quotation/${projectId}`);
 await panel().getByRole('button',{name:term('Select skylights to remove'),exact:true}).click();
 await expect(panel().getByRole('checkbox')).toHaveCount(1);
 await panel().getByRole('checkbox').check();await create().click();
 expect(revisions[0].contract.quotation.lines).toEqual([initial.lines[0]]);
 expect(revisions[0].contract.quotation.total).toBe(650000);
 expect(revisions[1].contract.quotation.total).toBe(1050000);
 await expect(page.locator('.document-reference dd').first()).toHaveText('QT-PRJ-SKY-REV-R5-A2');
 const discardedReference=await page.locator('.document-reference dd').first().innerText();
 expect(discardedReference).toBe('QT-PRJ-SKY-REV-R5-A2');
 await panel().getByRole('link',{name:term('Review existing revision'),exact:true}).click();
 await expect(page).toHaveURL(`/contract/${projectId}`);
 await actions().getByRole('button',{name:term('Discard unsigned revision'),exact:true}).click();
 expect(revisions[0].superseded_at).toBe(timestamp);
 expect(revisions[1].status).toBe('signed');
 await page.goto(`/quotation/${projectId}`);
 await expect(page.locator('.document-total strong')).toHaveText(localizedMoney(locale,1050000));
 await panel().getByRole('button',{name:term('Select skylights to remove'),exact:true}).click();
 await panel().getByRole('checkbox').check();await create().click();
 expect(revisions[0].contract.quotation.lines).toEqual([initial.lines[0]]);
 await expect(page.locator('.document-reference dd').first()).toHaveText('QT-PRJ-SKY-REV-R5-A3');
 const amendedQuotationReference=await page.locator('.document-reference dd').first().innerText();
 expect(revisions[0].contract.quotation.version).toBe(revisions[1].contract.quotation.version);
 await page.reload();
 await expect(page.locator('.document-total strong')).toHaveText(localizedMoney(locale,650000));
 await page.goto(`/contract/${projectId}`);
 await expect(page.getByRole('combobox',{name:term('Contract version'),exact:true})).toHaveValue(revisions[0].id);
 await expect(page.locator('[data-contract-revision-status="pending_approval"]')).toBeVisible();
 const hasPaymentSummary=await page.locator('[data-contract-payment-summary]').count()>0;
 if(hasPaymentSummary)await expect(page.locator('[data-contract-payment-summary]')).toHaveAttribute('data-payment-status','unavailable');
 await page.getByRole('combobox',{name:term('Contract version'),exact:true}).selectOption('original');
 if(hasPaymentSummary)await expect(page.locator('[data-contract-payment-summary]')).toHaveAttribute('data-payment-status','confirmed');
 await page.getByRole('combobox',{name:term('Contract version'),exact:true}).selectOption(revisions[0].id);
 await page.emulateMedia({media:'print'});
 await expect(page.locator('[data-contract-revision-status="pending_approval"]')).toBeVisible();
 await page.emulateMedia({media:'screen'});
 await page.goto(`/qa/overview/${projectId}`);
 await expect(page.locator('.document-reference dd').first()).toHaveText(amendedQuotationReference);
 await expect(page.locator('.document-parties')).toContainText('Signed client');
 await expect(page.locator('[data-document-project-name]')).toContainText(project.project_name);
 await expect(page.locator('.document-parties')).not.toContainText(liveProject.project_name);
 await expect(page.getByRole('region',{name:term('Contract revision review'),exact:true})).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 expect(originalFlow).toEqual(before);expect(posts.map(row=>row.action)).toEqual(['remove-skylights','approve','sign','remove-skylights','discard-skylight-revision','remove-skylights']);
 expect(errors).toEqual([]);expect(unexpected).toEqual([]);
});
