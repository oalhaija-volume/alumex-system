import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { buildAgreement2027Snapshot, emptyAgreement2027Fields } from '../../src/lib/contracts/agreement2027';
import { agreement2027Terms } from '../../src/lib/contracts/agreement2027Content';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { ContractSnapshot, SalesFlow } from '../../src/lib/workflow/types';
import type { ContractDocumentRevision } from '../../src/lib/contracts/documentRevisions';
import type { AppRole } from '../../src/lib/auth/roles';
import type { QuoteSnapshot } from '../../src/lib/workflow/pricing';

// Browser plugin unavailable. Exercise the actual contract UI with isolated
// local fixtures; every external request and unintended mutation is blocked.
const base='http://localhost:3003',projectId='11111111-1111-4111-8111-111111111187',revisionId='22222222-2222-4222-8222-222222222287',actorId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const endpoint=`/api/sales-flow/${projectId}`,revisionsEndpoint=`/api/projects/${projectId}/contract-revisions`,time='2026-12-07T10:00:00Z';
const output=resolve(`.next/cache/temporary-paper-contracts-${process.pid}`),headless=resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({serviceWorkers:'block',video:'off',launchOptions:{executablePath:existsSync(headless)?headless:undefined}});
let bundle='',styles='';
type ProbeWindow=Window&{__paperPrints:string[]};

test.beforeAll(async({request})=>{
 test.setTimeout(60000);mkdirSync(output,{recursive:true});
 const entry=resolve(output,'entry.tsx'),loader=resolve(output,'typescript-loader.cjs'),cssLoader=resolve(output,'css-loader.cjs');
 writeFileSync(entry,`import React from'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{ContractWorkspace}from'@/components/workflow/ContractWorkspace';import{ProjectDocuments}from'@/components/workflow/ProjectOverviewDocuments';import{canPrintSalesContract,canUseTemporaryPaperContract}from'@/lib/contracts/paperWorkflow';import type{ProjectOverviewData}from'@/lib/workflow/projectOverview';function Overview(){const[data,setData]=React.useState<ProjectOverviewData|null>(null);React.useEffect(()=>{fetch('/api/projects/${projectId}?section=contract').then(response=>response.json()).then(setData);},[]);return data?<ProjectDocuments data={data} kind="contract" onRevisionUpdated={updated=>setData(current=>current?{...current,documentRevisions:(current.documentRevisions??[]).map(row=>row.id===updated.id?updated:row)}:current)}/>:<p>Loading contract…</p>;}const role=document.documentElement.dataset.role;createRoot(document.getElementById('root')!).render(<I18nProvider>{document.documentElement.dataset.surface==='overview'?<Overview/>:<ContractWorkspace projectId="${projectId}" allowPrinting={canPrintSalesContract(role)} allowPaperSigning={canUseTemporaryPaperContract(role)}/>}</I18nProvider>);`);
 writeFileSync(loader,`const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
 writeFileSync(cssLoader,`const postcss=require('postcss');const{createHash}=require('node:crypto');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();const salt=createHash('sha256').update(this.resourcePath).digest('hex').slice(0,8);postcss([local(),scope({generateScopedName:name=>'qa_paper_'+salt+'_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
 const require=createRequire(resolve('package.json')),{webpack}=require('next/dist/compiled/webpack/webpack');type Stats={hasErrors():boolean;toString(options:{all:boolean;errors:boolean}):string};
 await new Promise<void>((accept,reject)=>webpack({mode:'production',target:'web',context:process.cwd(),devtool:false,entry,output:{path:output,filename:'paper.js'},resolve:{extensions:['.tsx','.ts','.js','.json'],alias:{'@':resolve('src')}},module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:[loader]},{test:/\.module\.css$/,use:[cssLoader]}]},plugins:[new webpack.DefinePlugin({'process.env':JSON.stringify({NODE_ENV:'production'})}),new webpack.optimize.LimitChunkCountPlugin({maxChunks:1})],optimization:{minimize:false},performance:{hints:false}},(error:Error|null,stats:Stats)=>error?reject(error):stats.hasErrors()?reject(new Error(stats.toString({all:false,errors:true}))):accept()));
 bundle=readFileSync(resolve(output,'paper.js'),'utf8');const login=await request.get('/login');expect(login.status()).toBe(200);styles=[...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match=>match[0]).join('');
});

async function mount(page:Page,context:BrowserContext,locale:'en'|'ar',kind:'original'|'revision',role:AppRole='Indoor Sales',sourceLayout=false,options:{surface?:'contract'|'overview';revisionReason?:ContractDocumentRevision['revision_reason'];compact?:boolean}={}){
 const surface=options.surface??'contract',pathname=surface==='overview'?`/projects/${projectId}`:`/contract/${projectId}`;
 const messages=JSON.parse(readFileSync(resolve(`messages/${locale}.json`),'utf8')),terms=messages.terms as Record<string,string>,term=(key:string)=>terms[key]??key;
 const quote:QuoteSnapshot={lines:[],additionalItems:[],total:1000000,currency:'IQD',createdAt:time,preparedBy:actorId,version:1};
 const contract:ContractSnapshot={number:'CT-TEMPORARY-PAPER-0187',createdAt:time,createdBy:actorId,template:'residential',branch:'Karkh',client:{name:'Saved paper client',mobile:null,client_type:'individual'},project:{name:'Saved paper project',number:'PRJ-PAPER-0187',address:'Baghdad',branch:'Karkh'},quotation:quote,terms:[{title:'Saved contract terms',text:'THE COMPLETE ORIGINAL CONTRACT. Finance confirms payment before Operations.'}]};
 if(sourceLayout){const fields=emptyAgreement2027Fields();Object.assign(fields,{clientLegalName:'Saved paper client',ownerName:'Saved paper client',directPhone:'07700000187',companyRepresentativeName:'PAPER COMPANY SIGNER'});contract.terms=agreement2027Terms('residential');contract.agreement2027={...buildAgreement2027Snapshot(quote,'residential',fields),compactLayout:options.compact?true:undefined,selectedProductsOnly:options.compact?true:undefined};}
 const flow:SalesFlow={project_id:projectId,revision:4,stage:kind==='original'?'contract':'signed',quotation:quote,contract,signed_at:kind==='original'?null:time,evidence:kind==='original'?null:{method:'hard_copy',signer:'Original signer'},accepted_at:null,accepted_by:null};
 const documentRevision:ContractDocumentRevision={id:revisionId,project_id:projectId,document_revision:1,source_workflow_revision:4,source_signed_at:time,format_version:'billable-opening-schedule-v1',revision_reason:options.revisionReason??'scope_addition',superseded_at:null,status:'approved',revision:2,contract:{...structuredClone(contract),number:contract.number+'-R1',quotation:{...quote,total:1250000,version:2},terms:[{title:'Saved revised terms',text:'THE COMPLETE REVISED CONTRACT INCLUDING THE ADDITION.'}]},created_by:actorId,created_at:time,approved_by:actorId,approved_at:time,signed_at:null,evidence:null};
 const before=structuredClone(flow),beforeRevision=structuredClone(documentRevision),posts:{path:string;body:Record<string,unknown>}[]=[],errors:string[]=[],unexpected:string[]=[];
 await context.addInitScript(value=>{localStorage.setItem('alumex_locale',value);Reflect.deleteProperty(Navigator.prototype,'serviceWorker');(window as unknown as ProbeWindow).__paperPrints=[];window.print=()=>{const portal=document.querySelector('[data-finance-contract-print]');if(!portal||portal.querySelectorAll('.commercial-document').length!==1)throw Error('Isolated contract document missing');(window as unknown as ProbeWindow).__paperPrints.push(portal.textContent??'');};},locale);
 page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());if(url.origin!==base){unexpected.push(req.method()+' '+url.origin);return route.abort('blockedbyclient');}
  if(url.pathname===pathname&&req.resourceType()==='document')return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="${locale}" dir="${locale==='ar'?'rtl':'ltr'}" data-role="${role}" data-surface="${surface}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Temporary contract signing</title></head><body><aside>PRIVATE WORKSPACE CONTROLS</aside><div id="root"></div><script src="/qa/paper.js"></script></body></html>`});
  if(url.pathname==='/qa/paper.js')return route.fulfill({contentType:'text/javascript',body:bundle});
  if(req.method()==='POST'){
   const body=req.postDataJSON() as Record<string,unknown>;posts.push({path:url.pathname,body});assert.equal(role,'Indoor Sales');assert.equal(body.action,'sign');
   if(kind==='original'){assert.equal(url.pathname,endpoint);assert.equal(body.revision,4);assert.equal(body.method,'hard_copy');assert.equal(body.consent,true);assert.equal('signature'in body,false);flow.stage='signed';flow.revision=5;flow.signed_at=time;flow.evidence={method:'hard_copy',signer:String(body.signer)};return route.fulfill({json:{flow}});}
   assert.equal(url.pathname,revisionsEndpoint);assert.deepEqual(body,{action:'sign',id:revisionId,revision:2,evidence:{method:'hard_copy',signer:'Paper client signer',confirmed:true}});documentRevision.status='signed';documentRevision.revision=3;documentRevision.signed_at=time;documentRevision.evidence={method:'hard_copy',signer:'Paper client signer'};return route.fulfill({json:{documentRevision}});
  }
  if(!['GET','HEAD'].includes(req.method())){unexpected.push(req.method()+' '+url.pathname);return route.fulfill({status:405,json:{error:'Unexpected mutation blocked'}});}
  if(url.pathname===endpoint)return route.fulfill({json:{project:{sales_status:kind==='original'?'contract_generated':'contract_signed',additional_openings_state:null},flow,contractPayment:{status:'unconfirmed',receipt:null}}});
  if(url.pathname===revisionsEndpoint)return route.fulfill({json:{documentRevisions:kind==='revision'?[documentRevision]:[]}});
  if(url.pathname===`/api/projects/${projectId}`)return route.fulfill({json:{actor:{id:actorId,role,branch:'Karkh'},project:{id:projectId,project_number:'PRJ-PAPER-0187',project_name:'Saved paper project',branch:'Karkh'},flow,history:[],documentRevisions:kind==='revision'?[documentRevision]:[],contractPayment:{status:'unconfirmed',receipt:null}}});
  if(url.pathname==='/api/workspace')return route.fulfill({json:{actor:{id:actorId,role,branch:'Karkh'},projects:[]}});
  if(url.pathname.startsWith('/api/')){unexpected.push(req.method()+' '+url.pathname);return route.fulfill({status:404,json:{error:'Unknown fixture API'}});}
  return route.continue();
 });
 await page.goto(pathname+(surface==='overview'?'?section=contract':''));await expect(page).toHaveTitle(messages.app.title);if(surface==='contract')await expect(page.getByRole('heading',{name:term('Client contract'),exact:true})).toBeVisible();await expect(page.locator('.commercial-document')).toHaveCount(1);
 return{term,flow,before,documentRevision,beforeRevision,posts,errors,unexpected};
}

for(const locale of['en','ar']as const)for(const kind of['original','revision']as const)test(`${locale}: Indoor Sales prints the ${kind} contract before payment and records its paper signature`,async({page,context},testInfo)=>{
 const x=await mount(page,context,locale,kind),paper=page.locator('.commercial-document');
 const printButton=page.getByRole('button',{name:x.term(kind==='original'?'Print for client signature':'Print contract'),exact:true});
 await expect(printButton).toBeEnabled();await printButton.click();await expect.poll(()=>page.evaluate(()=>(window as unknown as ProbeWindow).__paperPrints.length)).toBe(1);
 const printed=await page.evaluate(()=>(window as unknown as ProbeWindow).__paperPrints[0]);expect(printed).toContain(kind==='original'?'THE COMPLETE ORIGINAL CONTRACT':'THE COMPLETE REVISED CONTRACT');expect(printed).not.toContain('PRIVATE WORKSPACE CONTROLS');expect(x.posts).toEqual([]);
 expect(x.flow).toEqual(x.before);expect(x.documentRevision.signed_at).toBeNull();
 await expect(page.locator('[data-finance-contract-print] [data-contract-signature-space]')).toHaveCount(1);
 await page.emulateMedia({media:'print'});await expect(page.locator('[data-finance-contract-print]')).toBeVisible();await expect(page.locator('#root')).not.toBeVisible();await page.emulateMedia({media:'screen'});await page.evaluate(()=>dispatchEvent(new Event('afterprint')));await expect(page.locator('[data-finance-contract-print]')).toHaveCount(0);
 const scope=kind==='revision'?page.getByRole('region',{name:x.term('Contract revision review'),exact:true}):page;
 await scope.getByRole('button',{name:x.term('Client signed hard copy'),exact:true}).click();
 const save=scope.getByRole('button',{name:x.term(kind==='original'?'Record hard-copy signature & send to Finance':'Save revised contract signature'),exact:true});await expect(save).toBeDisabled();
 await scope.getByRole('textbox',{name:x.term('Client signer’s full name'),exact:true}).fill('Paper client signer');await expect(save).toBeDisabled();
 await scope.getByRole('checkbox',{name:x.term('I confirm the client has signed the complete printed contract shown above.'),exact:true}).check();await expect(save).toBeEnabled();
 await page.screenshot({path:testInfo.outputPath(`${locale}-${kind}-paper-ready.png`),fullPage:true});await save.click();await expect(save).toHaveCount(0);expect(x.posts).toHaveLength(1);
 if(kind==='original'){expect(x.flow.stage).toBe('signed');await expect(page.getByRole('button',{name:x.term('Print for client signature'),exact:true})).toHaveCount(0);await expect(page.getByText(x.term('Signed contract saved. Finance must confirm a payment or record an authorized exception before this project moves to Operations.'),{exact:true})).toBeVisible();}else expect(x.flow).toEqual(x.before);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await expect(paper).toContainText('Paper client signer');expect(x.errors).toEqual([]);expect(x.unexpected).toEqual([]);
});

for(const kind of['original','revision']as const)test(`Admin prints the unsigned ${kind} contract while retaining digital-only signing`,async({page,context})=>{
 const role='Admin';
 const x=await mount(page,context,'en',kind,role);await expect(page.getByRole('button',{name:'Print contract',exact:true})).toBeEnabled();await expect(page.getByRole('button',{name:'Print for client signature',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Client signed hard copy',exact:true})).toHaveCount(0);await expect(page.locator('canvas')).toHaveCount(1);
 await page.getByRole('button',{name:'Print contract',exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as unknown as ProbeWindow).__paperPrints.length)).toBe(1);
 const printed=await page.evaluate(()=>(window as unknown as ProbeWindow).__paperPrints[0]);expect(printed).toContain(kind==='original'?'THE COMPLETE ORIGINAL CONTRACT':'THE COMPLETE REVISED CONTRACT');expect(printed).not.toContain('Original signer');
 await page.emulateMedia({media:'print'});await expect(page.locator('[data-finance-contract-print]')).toBeVisible();await expect(page.locator('#root')).not.toBeVisible();await page.emulateMedia({media:'screen'});await page.evaluate(()=>dispatchEvent(new Event('afterprint')));expect(x.flow).toEqual(x.before);expect(x.documentRevision).toEqual(x.beforeRevision);expect(x.posts).toEqual([]);expect(x.errors).toEqual([]);expect(x.unexpected).toEqual([]);
});

for(const role of['Sales Manager','Company Owner']as const)for(const kind of['original','revision']as const)test(`${role} retains digital-only ${kind} signing and its existing print restriction`,async({page,context})=>{
 const x=await mount(page,context,'en',kind,role);await expect(page.getByRole('button',{name:'Print contract',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Print for client signature',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Client signed hard copy',exact:true})).toHaveCount(0);await expect(page.locator('canvas')).toHaveCount(1);
 await page.emulateMedia({media:'print'});await expect(page.locator('.commercial-document')).not.toBeVisible();await page.emulateMedia({media:'screen'});expect(x.posts).toEqual([]);expect(x.errors).toEqual([]);expect(x.unexpected).toEqual([]);
});

for(const locale of['en','ar']as const)for(const surface of['contract','overview']as const)test(`${locale}: Admin prints an approved unsigned R1 contract from ${surface} with source stationery`,async({page,context},testInfo)=>{
 const x=await mount(page,context,locale,'revision','Admin',true,{surface,revisionReason:'client_name_correction',compact:true});
 await expect(page.getByRole('button',{name:x.term('Print contract'),exact:true})).toBeEnabled();await expect(page.locator('[data-contract-screen-only]')).toHaveCount(0);await expect(page.getByRole('button',{name:x.term('Client signed hard copy'),exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:x.term('Print contract'),exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as unknown as ProbeWindow).__paperPrints.length)).toBe(1);
 const portal=page.locator('[data-finance-contract-print]');await expect(portal).toContainText(x.documentRevision.contract.number);await expect(portal).not.toContainText('Original signer');await expect(portal.locator('[data-agreement-page]')).not.toHaveCount(0);
 await page.emulateMedia({media:'print'});await expect(portal).toBeVisible();await expect(page.locator('#root')).not.toBeVisible();await expect(page.getByText('PRIVATE WORKSPACE CONTROLS',{exact:true})).not.toBeVisible();
 const pdfPath=testInfo.outputPath(`${locale}-admin-${surface}-unsigned-r1.pdf`);await page.pdf({path:pdfPath,printBackground:true,preferCSSPageSize:true});expect((await PDFDocument.load(readFileSync(pdfPath))).getPageCount()).toBeGreaterThan(0);
 await page.emulateMedia({media:'screen'});await page.evaluate(()=>dispatchEvent(new Event('afterprint')));await expect(portal).toHaveCount(0);expect(x.flow).toEqual(x.before);expect(x.documentRevision).toEqual(x.beforeRevision);expect(x.posts).toEqual([]);expect(x.errors).toEqual([]);expect(x.unexpected).toEqual([]);
});

test('Branch Manager overview keeps contract printing restricted',async({page,context})=>{
 const x=await mount(page,context,'en','revision','Branch Manager',false,{surface:'overview'});await expect(page.getByRole('button',{name:x.term('Print contract'),exact:true})).toHaveCount(0);await expect(page.locator('[data-contract-screen-only]')).toHaveCount(1);
 await page.emulateMedia({media:'print'});await expect(page.locator('.commercial-document')).not.toBeVisible();expect(x.posts).toEqual([]);expect(x.errors).toEqual([]);expect(x.unexpected).toEqual([]);
});

for(const locale of['en','ar']as const)test(`${locale}: Indoor Sales prints the unsigned source-pdf-2027 contract before payment with complete stationery`,async({page,context},testInfo)=>{
 test.setTimeout(60000);const x=await mount(page,context,locale,'original','Indoor Sales',true);await expect(page.locator('[data-agreement-page]')).toHaveCount(7);
 await page.getByRole('button',{name:x.term('Print for client signature'),exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as unknown as ProbeWindow).__paperPrints.length)).toBe(1);
 await page.emulateMedia({media:'print'});const portal=page.locator('[data-finance-contract-print]');await expect(portal).toBeVisible();await expect(portal.locator('.commercial-document')).toHaveCount(1);await expect(portal.locator('[data-agreement-page]')).toHaveCount(7);await expect(page.locator('#root')).not.toBeVisible();
 await expect(portal.locator('[data-agreement-company-signature]')).toContainText('PAPER COMPANY SIGNER');expect(await portal.locator('[data-agreement-page]').evaluateAll(pages=>pages.every(element=>element.scrollWidth<=element.clientWidth+2))).toBe(true);
 const path=testInfo.outputPath(`${locale}-unsigned-paper-source-contract.pdf`);await page.pdf({path,printBackground:true,preferCSSPageSize:true});const pdf=await PDFDocument.load(readFileSync(path));expect(pdf.getPageCount()).toBeGreaterThanOrEqual(7);expect(pdf.getPageCount()).toBeLessThanOrEqual(9);
 if(process.platform==='darwin'){
  const extractor=resolve(output,'extract-paper-pdf.swift');writeFileSync(extractor,'import Foundation\nimport PDFKit\nlet document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!\nlet result: [String: Any] = ["text": document.string ?? "", "pageTexts": (0..<document.pageCount).map { document.page(at: $0)?.string ?? "" }]\nlet data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])\nprint(String(data: data, encoding: .utf8)!)\n');
  const extracted=JSON.parse(execFileSync('swift',['-module-cache-path',resolve(output,'swift-cache'),extractor,path],{encoding:'utf8',maxBuffer:4*1024*1024}))as{text:string;pageTexts:string[]};const compact=(value:string)=>value.normalize('NFKC').replace(/[\s\u200e\u200f\u202a-\u202e]/g,'');expect(compact(extracted.pageTexts[0])).toContain('CT-TEMPORARY-PAPER-0187');expect(extracted.pageTexts.every(text=>text.trim().length>0)).toBe(true);expect(compact(extracted.text)).not.toContain('PRIVATEWORKSPACECONTROLS');writeFileSync(testInfo.outputPath(`${locale}-unsigned-paper-pdf-proof.json`),JSON.stringify(extracted,null,2));
 }
 await page.emulateMedia({media:'screen'});await page.evaluate(()=>dispatchEvent(new Event('afterprint')));expect(x.flow.signed_at).toBeNull();expect(x.flow.stage).toBe('contract');expect(x.posts).toEqual([]);expect(x.errors).toEqual([]);expect(x.unexpected).toEqual([]);
});
