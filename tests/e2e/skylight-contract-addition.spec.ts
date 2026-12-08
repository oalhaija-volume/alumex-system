import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildSkylightQuotationAddition } from '../../src/lib/contracts/skylightQuotationAddition';
import { skylightCharge, type QuoteSnapshot, type MeasuredOpening } from '../../src/lib/workflow/pricing';
import type { ContractDocumentRevision } from '../../src/lib/contracts/documentRevisions';
import type { SalesFlow } from '../../src/lib/workflow/types';
import type { SkylightProjectQuotation } from '../../src/lib/skylight-workflow/types';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';

// Browser connector unavailable. Mount the real components against isolated
// local API fixtures; no employee session or production project is changed.
const output=resolve(`.next/cache/skylight-contract-addition-${Date.now()}-${process.pid}`);
const headless=resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({serviceWorkers:'block',video:'off',launchOptions:{executablePath:existsSync(headless)?headless:undefined}});
const projectId='11111111-1111-4111-8111-111111111111', openingId='22222222-2222-4222-8222-222222222222', jobId='33333333-3333-4333-8333-333333333333', actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const at='2026-12-08T10:00:00Z';
const opening:MeasuredOpening={id:openingId,floor:'Roof',room:'Atrium',width:400,height:300,quantity:2,opening_type:'Skylight',opening_direction:null};
const window={...opening,id:'window',opening_type:'Window',opening_direction:'Sliding'};
const quotation:QuoteSnapshot={lines:[{opening:window,system:{id:'system',name:'Alumex',unit:'sqm',quantity:1,rate:500000,total:500000},glass:null,extras:[],area:1,total:500000},{opening,system:skylightCharge(opening,undefined),glass:null,extras:[],area:24,total:0}],additionalItems:[],total:500000,currency:'IQD',version:3,preparedBy:actor,createdAt:at,skylightsPricedSeparately:true};
const flow:SalesFlow={project_id:projectId,revision:17,stage:'operations',quotation,contract:{number:'CT-SKY-ORIGINAL',quotation,createdAt:at,createdBy:actor,client:{name:'Client',mobile:null,client_type:'individual'},project:{number:'PRJ-SKY-CONTRACT',name:'Skylight attachment fixture',address:'Baghdad'},terms:[{title:'Delivery',text:'Preserve agreed delivery'}]},signed_at:at,evidence:{method:'hard_copy',signer:'Original contract signer'},accepted_at:at,accepted_by:actor};
const job={id:jobId,project_id:projectId,opening_id:openingId,status:'completed',revision:2,request_cycle:1,opening_snapshot:opening,selling_price_iqd:100000,completed_at:at};
const quote:SkylightProjectQuotation={reference:'SQ-PRJ-SKY-CONTRACT',issuedAt:at,workflowRevision:17,project:{id:projectId,name:'Skylight attachment fixture',number:'PRJ-SKY-CONTRACT',address:'Baghdad'},client:{name:'Client',mobile:null},items:[{opening,status:'completed',unitPriceIqd:100000,totalIqd:200000,completedAt:at,calculationId:jobId,calculationRevision:2,requestCycle:1}],pricedTotalIqd:200000,hasPendingPrices:false};
let bundle='',styles='';

test.beforeAll(async({request})=>{
 test.setTimeout(60000);mkdirSync(output,{recursive:true});
 writeFileSync(resolve(output,'entry.tsx'),`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {SkylightContractAttachment} from '@/components/workflow/SkylightContractAttachment';import {ContractRevisionActions} from '@/components/contracts/ContractRevisionActions';function App(){const[rows,setRows]=useState([]);const update=row=>setRows(old=>[row,...old.filter(saved=>saved.id!==row.id)]);return <I18nProvider><main className="mx-auto max-w-5xl p-5"><h1>Contract skylight quotation fixture</h1><SkylightContractAttachment projectId="${projectId}" flow={${JSON.stringify(flow)}} revisions={rows} closed={false} onCreated={update}/>{rows[0]&&<><p data-testid="combined-total">{rows[0].contract.quotation.total}</p><ContractRevisionActions key={rows[0].id+':'+rows[0].revision} documentRevision={rows[0]} canManage allowPaperSigning onUpdated={update}/></>}</main></I18nProvider>}createRoot(document.getElementById('root')).render(<App/>);`);
 writeFileSync(resolve(output,'typescript-loader.cjs'),`const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
 const require=createRequire(resolve('package.json')),{webpack}=require('next/dist/compiled/webpack/webpack');
 type Stats={hasErrors():boolean;toString(options:{all:boolean;errors:boolean}):string};
 await new Promise<void>((accept,reject)=>webpack({mode:'production',target:'web',context:process.cwd(),devtool:false,entry:resolve(output,'entry.tsx'),output:{path:output,filename:'skylight-contract-addition.js'},resolve:{extensions:['.tsx','.ts','.js','.json'],alias:{'@':resolve('src')}},module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:[resolve(output,'typescript-loader.cjs')]}]},plugins:[new webpack.DefinePlugin({'process.env':JSON.stringify({NODE_ENV:'production'})}),new webpack.optimize.LimitChunkCountPlugin({maxChunks:1})],optimization:{minimize:false},performance:{hints:false}},(error:Error|null,stats:Stats)=>error?reject(error):stats.hasErrors()?reject(new Error(stats.toString({all:false,errors:true}))):accept()));
 bundle=readFileSync(resolve(output,'skylight-contract-addition.js'),'utf8');
 const login=await request.get('/login');expect(login.status()).toBe(200);
 const links=[...(await login.text()).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(match=>match[1].replaceAll('&amp;','&'));
 styles=(await Promise.all(links.map(async path=>{const response=await request.get(path);expect(response.ok()).toBe(true);return response.text();}))).join('\n');
});

for(const locale of['en','ar']as const)test(`${locale}: client-signed Skylight quote joins a fresh contract revision while original signed scope stays TBD`,async({page},testInfo)=>{
 const term=(key:string)=>(locale==='ar'?ar.terms:en.terms as Record<string,string>)[key as keyof typeof en.terms]??key;
 const source=structuredClone(flow),posts:Record<string,unknown>[]=[],errors:string[]=[],unexpected:string[]=[];
 let saved:ContractDocumentRevision|undefined;
 page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(value=>localStorage.setItem('alumex_locale',value),locale);
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!=='http://localhost:3003')return route.abort('blockedbyclient');
  if(req.resourceType()==='document')return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="${locale}" dir="${locale==='ar'?'rtl':'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style></head><body><div id="root"></div><script src="/qa/skylight-contract-addition.js"></script></body></html>`});
  if(url.pathname==='/qa/skylight-contract-addition.js')return route.fulfill({contentType:'text/javascript',body:bundle});
  if(url.pathname==='/api/skylight-calculations'&&req.method()==='GET')return route.fulfill({json:quote});
  if(url.pathname===`/api/projects/${projectId}/contract-revisions`&&req.method()==='POST'){
   const body=req.postDataJSON();posts.push(body);
   if(body.action==='add-skylight-quotation'){
    expect(body).toEqual({action:'add-skylight-quotation',sourceRevision:17,sourceDocumentId:null,calculationVersions:[{id:jobId,revision:2,requestCycle:1}],signerName:'Separate quotation client',clientSignedQuotationConfirmed:true});
    const contract=buildSkylightQuotationAddition({source:source.contract!,currentQuotation:source.quotation,calculations:[job],expectedVersions:body.calculationVersions,projectId,signerName:body.signerName,confirmed:true,reference:quote.reference,actorId:actor,createdAt:at,number:'CT-SKY-ORIGINAL-R1'});
    saved={id:'44444444-4444-4444-8444-444444444444',project_id:projectId,document_revision:1,source_workflow_revision:17,source_signed_at:at,format_version:'billable-opening-schedule-v1',revision_reason:'scope_addition',superseded_at:null,status:'pending_approval',revision:1,contract,created_by:actor,created_at:at,approved_by:null,approved_at:null,signed_at:null,evidence:null};
   }else if(body.action==='approve'){
    expect(body.confirmed).toBe(true);expect(body.revision).toBe(1);saved={...saved!,status:'approved',revision:2,approved_by:actor,approved_at:at};
   }else if(body.action==='sign'){
    expect(body.revision).toBe(2);expect(body.evidence).toEqual({method:'hard_copy',signer:'Revised contract client',confirmed:true});saved={...saved!,status:'signed',revision:3,signed_at:at,evidence:body.evidence};
   }else throw new Error('Unexpected contract mutation');
   return route.fulfill({json:{documentRevision:saved}});
  }
  if(url.pathname.startsWith('/api/')){unexpected.push(req.method()+' '+url.pathname);return route.fulfill({status:404,json:{error:'Unexpected API blocked by fixture'}});}
  return route.continue();
 });
 await page.goto('/qa/skylight-contract-addition');
 await page.getByRole('button',{name:term('Review signed skylight quotation'),exact:true}).click();
 const add=page.getByRole('button',{name:term('Create contract revision with skylight quotation'),exact:true});
 await expect(add).toBeDisabled();await page.getByRole('textbox',{name:term('Client signer’s full name'),exact:true}).fill('Separate quotation client');await expect(add).toBeDisabled();
 await page.getByRole('checkbox',{name:term('I confirm the client signed the complete separate skylight quotation shown above.'),exact:true}).check();await add.click();
 await expect(page.getByTestId('combined-total')).toHaveText('700000');
 const approve=page.getByRole('button',{name:term('Approve revised contract'),exact:true});await expect(approve).toBeDisabled();
 await page.getByRole('checkbox',{name:term('I confirm the client approved this revised contract.'),exact:true}).check();await approve.click();
 await page.getByRole('button',{name:term('Client signed hard copy'),exact:true}).click();
 await page.getByRole('textbox',{name:term('Client signer’s full name'),exact:true}).fill('Revised contract client');
 const sign=page.getByRole('button',{name:term('Save revised contract signature'),exact:true});await expect(sign).toBeDisabled();
 await page.getByRole('checkbox',{name:term('I confirm the client has signed the complete printed contract shown above.'),exact:true}).check();await sign.click();
 await expect(sign).toHaveCount(0);expect(posts.map(post=>post.action)).toEqual(['add-skylight-quotation','approve','sign']);
 expect(saved?.status).toBe('signed');expect(saved?.contract.quotation.lines[1].system.pricePending).toBe(true);expect(saved?.contract.quotation.lines[1].total).toBe(0);expect(saved?.contract.quotation.total).toBe(700000);
 expect(saved?.contract.quotation.additionalItems?.at(-1)?.total).toBe(200000);expect(flow).toEqual(source);expect(errors).toEqual([]);expect(unexpected).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:testInfo.outputPath(`skylight-contract-addition-${locale}.png`),fullPage:true});
});
