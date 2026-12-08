import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { buildSkylightQuotationAddition, skylightQuotationChargeId } = load('lib/contracts/skylightQuotationAddition');
const { applyQuotationDiscount, skylightCharge } = load('lib/workflow/pricing');
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('lib/contracts/agreement2027');
const projectId='11111111-1111-4111-8111-111111111111', jobId='22222222-2222-4222-8222-222222222222', openingId='33333333-3333-4333-8333-333333333333';
const createdAt='2026-12-08T10:00:00Z';

function fixture() {
 const opening={id:openingId,floor:'Roof',room:'Atrium',width:400,height:300,quantity:2,opening_type:'Skylight',opening_direction:null};
 const sky={opening,system:skylightCharge(opening,undefined),glass:null,extras:[],area:24,total:0};
 const window={opening:{...opening,id:'window',opening_type:'Window',opening_direction:'Sliding',quantity:1},system:{id:'window',name:'Alumex',unit:'sqm',quantity:12,rate:50000,total:600000},glass:null,extras:[],area:12,total:600000};
 const quotation={lines:[window,sky],additionalItems:[],total:600000,currency:'IQD',version:3,preparedBy:'original-sales',createdAt,skylightsPricedSeparately:true};
 const fields=emptyAgreement2027Fields();fields.clientLegalName='Client';
 const agreement2027=buildAgreement2027Snapshot(quotation,'commercial',fields);
 agreement2027.fields.companyRepresentativeSignature='old-company-signature';agreement2027.fields.approvals.salesEngineer.signature='old-approval';
 const source={quotation,number:'CONTRACT',createdAt,createdBy:'original-sales',approvedAt:createdAt,template:'commercial',client:{name:'Client',mobile:null,client_type:'individual'},project:{name:'Project',number:'PRJ-1',address:''},terms:[{title:'Delivery',text:'Preserve agreed delivery'}],agreement2027};
 return {source,currentQuotation:structuredClone(quotation),calculations:[{id:jobId,project_id:projectId,opening_id:openingId,status:'completed',revision:2,request_cycle:1,opening_snapshot:structuredClone(opening),selling_price_iqd:100000,completed_at:createdAt}],expectedVersions:[{id:jobId,revision:2,requestCycle:1}],projectId,signerName:'  Client signer  ',confirmed:true,reference:'SQ-PRJ-1',actorId:'sales',createdAt,number:'CONTRACT-R1'};
}

test('signed standalone Skylight prices append as priced scope while every executed source line stays exact',()=>{
 const input=fixture(),before=structuredClone(input);const result=buildSkylightQuotationAddition(input);
 assert.deepEqual(input,before);assert.equal(result.quotation.total,800000);assert.equal(result.quotation.total-input.source.quotation.total,200000);
 assert.deepEqual(result.quotation.lines,input.source.quotation.lines);assert.equal(result.quotation.lines[1].system.pricePending,true);
 const item=result.quotation.additionalItems[0];assert.equal(item.id,skylightQuotationChargeId(jobId,1));assert.equal(item.rate,100000);assert.equal(item.quantity,2);assert.equal(item.total,200000);
 assert.deepEqual(item.skylightQuotationAcceptance,{method:'hard_copy',signer:'Client signer',confirmed:true,recordedAt:createdAt,recordedBy:'sales',quotationReference:'SQ-PRJ-1',calculationId:jobId,calculationRevision:2,requestCycle:1});
 assert.equal('signature' in item.skylightQuotationAcceptance,false);assert.equal(result.approvedAt,undefined);
 assert.deepEqual(item.skylightQuotationOpening,input.calculations[0].opening_snapshot);assert.match(item.name,/400 × 300 cm/);
 assert.equal(result.agreement2027.fields.companyRepresentativeSignature,'');assert.equal(result.agreement2027.fields.approvals.salesEngineer.signature,'');
 assert.equal(result.agreement2027.total,800000);assert.deepEqual(result.terms,input.source.terms);assert.equal(result.quotation.version,4);
});

test('attach requires complete matching current calculations and fresh quotation-version expectations',()=>{
 for(const change of [
  x=>{x.confirmed=false;},x=>{x.signerName='';},x=>{x.expectedVersions=[];},x=>{x.expectedVersions[0].revision++;},
  x=>{x.expectedVersions[0].requestCycle++;},x=>{x.calculations[0].status='draft';},x=>{x.calculations[0].opening_snapshot.width++;},
  x=>{x.calculations[0].selling_price_iqd=0;},x=>{x.calculations[0].selling_price_iqd=Number.MAX_SAFE_INTEGER;},x=>{x.calculations[0].project_id=openingId;},
 ]) {const input=fixture();change(input);const before=structuredClone(input);assert.throws(()=>buildSkylightQuotationAddition(input));assert.deepEqual(input,before);}
});

test('an attached calculation cannot be charged twice and already priced source Skylights cannot be added again',()=>{
 const input=fixture();const first=buildSkylightQuotationAddition(input);input.source=first;
 assert.throws(()=>buildSkylightQuotationAddition(input),/already included/);
 const priced=fixture();priced.source.quotation.lines[1].system=skylightCharge(priced.source.quotation.lines[1].opening,1);priced.source.quotation.lines[1].total=2;priced.source.quotation.total+=2;
 assert.throws(()=>buildSkylightQuotationAddition(priced),/already priced/);
});

test('reopening a calculation cycle or replacing its job cannot charge the same accepted physical Skylight again',()=>{
 const original=fixture(),accepted=buildSkylightQuotationAddition(original);
 for(const replaceJob of[false,true]){
  const input=fixture();input.source=structuredClone(accepted);
  input.calculations[0].revision=4;input.calculations[0].request_cycle=2;
  input.expectedVersions[0].revision=4;input.expectedVersions[0].requestCycle=2;
  if(replaceJob){input.calculations[0].id='44444444-4444-4444-8444-444444444444';input.expectedVersions[0].id=input.calculations[0].id;}
  const before=structuredClone(input);
  assert.throws(()=>buildSkylightQuotationAddition(input),/already included/);
  assert.deepEqual(input,before);
 }
});

test('a legacy percentage discount cannot silently reduce the separately signed engineer price',()=>{
 const input=fixture();input.source.quotation=applyQuotationDiscount(input.source.quotation,5);
 assert.throws(()=>buildSkylightQuotationAddition(input),/older contract has a percentage discount/);
});
