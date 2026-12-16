"use client";

import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { OperationalContract } from '@/lib/workflow/operations';
import { card, Notice, secondary, useResource, Workspace } from './ui';
import { OperationsCompletion } from './OperationsCompletion';

export function OperationsContractWorkspace({projectId}:{projectId:string}){
 const {term,formatNumber,formatDateTime}=useI18n();
 const {data,error,loading}=useResource<{projects:{id:string;contract:OperationalContract;handoff:{stage:string;revision:number}}[];canComplete:boolean}>('/api/operations');
 const project=data?.projects.find(project=>project.id===projectId);
 const contract=project?.contract;
 const [completedProject,setCompletedProject]=useState<string|null>(null);
 const canComplete=data?.canComplete===true&&project?.handoff.stage==='operations';
 return <Workspace title={term('Operations contract')} description={term('Signed project scope and technical details.')}>
  <style>{'@media print { body:has([data-operations-contract]) { display: none !important; } }'}</style>
  <div data-operations-contract><Notice error={error}/>
   <Link href="/operations" prefetch={false} className={`${secondary} mb-5 inline-flex`}>{term('Back to operations')}</Link>
   {completedProject===projectId?<p role="status" className={`${card} border-green-200 bg-green-50 font-medium text-green-900`}>{term('Project completed and sent to Finance for final payment confirmation.')}</p>:loading?<p>{term('Loading contract…')}</p>:!contract?<p className={card}>{term('No signed contract has been released to Operations for this project.')}</p>:<>
   {canComplete&&<div className="mb-5"><OperationsCompletion projectId={projectId} revision={project.handoff.revision} onCompleted={()=>setCompletedProject(projectId)}/></div>}
   <article className={`${card} space-y-6`}>
    <header className="border-b border-slate-200 pb-5"><p className="text-sm font-semibold text-blue-700"><bdi>{contract.number}</bdi></p><h2 className="mt-2 text-2xl font-semibold">{contract.project.name}</h2><p className="mt-2 text-sm text-slate-600"><bdi>{contract.project.number}</bdi> · {contract.documentRevision?term('Contract revision {number}',{number:formatNumber(contract.documentRevision)}):term('Original contract')}</p><p className="mt-2 text-sm">{term('Signed on')}: {formatDateTime(contract.signedAt)}</p></header>
    <section aria-label={term('Project details')} className="grid gap-4 text-sm sm:grid-cols-2"><div><p className="font-semibold">{term('Client')}</p><p className="mt-1">{contract.client.name}</p>{contract.client.mobile&&<p className="mt-1"><bdi dir="ltr">{contract.client.mobile}</bdi></p>}</div><div><p className="font-semibold">{term('Project address')}</p><p className="mt-1">{contract.project.address||'—'}</p></div></section>
    <section><h3 className="font-semibold">{term('Opening schedule')}</h3><div className="mt-4 grid gap-4 sm:grid-cols-2">{contract.openings.map((opening,index)=>{
     const specification=contract.specifications.find(row=>row.openingId===opening.id);
     const colors=contract.openingSpecifications.find(row=>row.openingId===opening.id);
     return <div key={opening.id} className="rounded-md border border-slate-200 p-4 text-sm"><h4 className="font-semibold">{term('Opening {number}',{number:formatNumber(index+1)})} · {term(opening.opening_type??'Opening')}</h4><p className="mt-2">{term(opening.floor??'')} · {term(opening.room??'')}</p><p className="mt-2"><bdi>{formatNumber(opening.width)} × {formatNumber(opening.height)}</bdi> {term('cm')} · {term('Quantity')}: {formatNumber(opening.quantity)}</p>{opening.opening_direction&&<p className="mt-2">{term(opening.opening_direction)}</p>}{specification&&<div className="mt-3 space-y-1"><p>{term(specification.system)} · {term(specification.glass)}</p>{specification.extras.map((extra,i)=><p key={i}>{term(extra.name)} · {formatNumber(extra.quantity)} {term(extra.unit)}</p>)}</div>}{colors&&<p className="mt-3 text-slate-600">{[colors.aluminumColor,colors.glassColor,colors.bottomFrame].filter(Boolean).join(' · ')}</p>}</div>;
    })}</div></section>
    {!!contract.additionalItems.length&&<section><h3 className="font-semibold">{term('Standalone products & facade services')}</h3><ul className="mt-4 space-y-3">{contract.additionalItems.map((item,index)=><li key={index} className="rounded-md bg-slate-50 p-4 text-sm"><p className="font-semibold">{term(item.name)} · {formatNumber(item.quantity)} {term(item.unit)}</p>{item.measurements?.map((area,i)=><p key={i} className="mt-2">{area.label} · <bdi>{formatNumber(area.width)} × {formatNumber(area.height)}</bdi> {term('m')} · {term('Quantity')}: {formatNumber(area.quantity)}</p>)}{item.extras?.map((extra,i)=><p key={i} className="mt-2">{term(extra.name)} · {formatNumber(extra.quantity)} {term(extra.unit)}</p>)}</li>)}</ul></section>}
   </article></>}
  </div>
 </Workspace>;
}
