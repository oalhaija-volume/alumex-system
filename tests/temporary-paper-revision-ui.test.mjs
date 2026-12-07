import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const projectId='11111111-1111-4111-8111-111111111111';
const revision={id:'22222222-2222-4222-8222-222222222222',project_id:projectId,document_revision:1,revision:2,status:'approved',revision_reason:'scope_addition',superseded_at:null,source_signed_at:null,approved_at:null,signed_at:null,evidence:null};
function fixture(props={}){
 const states=[],requests=[];let cursor=0,updated=null;
 const load=typeScriptModules({react:{...React,useState(initial){const index=cursor++;if(!(index in states))states[index]=typeof initial==='function'?initial():initial;return[states[index],value=>{states[index]=typeof value==='function'?value(states[index]):value;}];}},'react/jsx-runtime':jsxRuntime,
  '@/components/i18n/I18nProvider':{useI18n:()=>({term:value=>value,formatNumber:String,formatDateTime:String})},
  '@/lib/workflow/workspaceEvents':{notifyWorkspaceChanged(){}},
  './SignaturePad':{SignaturePad:()=>null},
  '@/components/workflow/ui':{button:'button',secondary:'secondary',card:'card',field:'field',Notice:()=>null,api:async(path,options)=>{requests.push({path,body:JSON.parse(options.body)});return{documentRevision:{...revision,status:'signed'}};}},
 });
 const {ContractRevisionActions}=load('components/contracts/ContractRevisionActions');
 const current={documentRevision:revision,canManage:true,onUpdated:value=>{updated=value;},...props};
 const render=()=>{cursor=0;return ContractRevisionActions(current);};
 function nodes(node){if(node==null||typeof node==='boolean')return[];if(Array.isArray(node))return node.flatMap(nodes);if(typeof node!=='object')return[];return[node,...nodes(node.props?.children)];}
 const text=node=>node==null||typeof node==='boolean'?'':Array.isArray(node)?node.map(text).join(''):typeof node==='object'?text(node.props?.children):String(node);
 const button=label=>nodes(render()).find(node=>node.type==='button'&&text(node)===label);
 const input=type=>nodes(render()).find(node=>node.type==='input'&&node.props.type===type);
 return{render,nodes,button,input,states,requests,current,get updated(){return updated;},flush:()=>new Promise(resolve=>setImmediate(resolve))};
}

test('revision paper signing is absent by default and digital approval remains required',()=>{
 const x=fixture();assert.equal(x.button('Client signed hard copy'),undefined);assert.equal(x.button('Save revised contract signature').props.disabled,true);
 x.states[1]='Digital client';x.states[4]=true;assert.equal(x.button('Save revised contract signature').props.disabled,true,'A digital signature is still required');
});

test('the explicit temporary grant permits paper evidence only after signer and fresh consent',async()=>{
 const x=fixture({allowPaperSigning:true});x.button('Client signed hard copy').props.onClick();assert.equal(x.button('Save revised contract signature').props.disabled,true);
 const signer=x.input(undefined);signer.props.onChange({target:{value:'  Paper client  '}});assert.equal(x.button('Save revised contract signature').props.disabled,true);
 x.input('checkbox').props.onChange({target:{checked:true}});assert.equal(x.button('Save revised contract signature').props.disabled,false);
 x.button('Save revised contract signature').props.onClick();await x.flush();
 assert.deepEqual(x.requests,[{path:`/api/projects/${projectId}/contract-revisions`,body:{action:'sign',id:revision.id,revision:2,evidence:{method:'hard_copy',signer:'Paper client',confirmed:true}}}]);
 assert.equal(x.updated.status,'signed');assert.equal('signature'in x.requests[0].body.evidence,false,'A paper confirmation never manufactures a digital signature');
});

test('switching between paper and digital clears consent and the captured signature',()=>{
 const x=fixture({allowPaperSigning:true});x.render();x.states[1]='Client';x.states[2]='data:image/png;base64,SAVED';x.states[4]=true;
 x.button('Client signed hard copy').props.onClick();assert.equal(x.states[2],'');assert.equal(x.states[4],false);assert.equal(x.button('Save revised contract signature').props.disabled,true);
 x.input('checkbox').props.onChange({target:{checked:true}});assert.equal(x.button('Save revised contract signature').props.disabled,false);
 x.button('Sign digitally').props.onClick();assert.equal(x.states[4],false);assert.equal(x.button('Save revised contract signature').props.disabled,true);
});

test('revoking the grant prevents a previously selected paper method from submitting without a digital signature',async()=>{
 const x=fixture({allowPaperSigning:true});x.button('Client signed hard copy').props.onClick();x.states[1]='Client';x.states[4]=true;x.current.allowPaperSigning=false;
 assert.equal(x.button('Client signed hard copy'),undefined);assert.equal(x.button('Save revised contract signature').props.disabled,true);
 x.button('Save revised contract signature').props.onClick();await x.flush();assert.deepEqual(x.requests,[]);
});

for(const props of[{canManage:false},{documentRevision:{...revision,superseded_at:'2026-12-07T10:00:00Z'}},{documentRevision:{...revision,status:'signed'}}])test(`paper grant never bypasses revision review state ${JSON.stringify(props)}`,()=>{
 const x=fixture({allowPaperSigning:true,...props});assert.equal(x.button('Client signed hard copy'),undefined);assert.equal(x.button('Save revised contract signature'),undefined);
});
