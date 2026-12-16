export type ProjectProgress={client_cancelled_at?:string|null;measurement_delayed?:boolean;structure_readiness:string;sales_status:string;status?:string|null;workflow_status?:string|null};
export const projectStages=[
 {id:'site',label:'Awaiting site readiness',action:'Follow up on site readiness'},
 {id:'measurement-delayed',label:'Visit needs rescheduling',action:'Arrange another measurement visit'},
 {id:'measurements',label:'Initial measurements',action:'Complete initial measurements'},
 {id:'quotation-preparation',label:'Ready for quotation',action:'Prepare the quotation'},
 {id:'quotation-response',label:'Quotation awaiting response',action:'Follow up on the quotation'},
 {id:'contract-preparation',label:'Quotation approved',action:'Prepare the contract'},
 {id:'contract-signature',label:'Contract awaiting signature',action:'Follow up on the signature'},
 {id:'handoff',label:'Signed · Awaiting first payment',action:'Await Finance payment confirmation'},
 {id:'operations',label:'Operations started',action:'Project is with Operations'},
 {id:'final-payment',label:'Awaiting final payment',action:'Finance confirms final payment'},
 {id:'delivery',label:'Ready for delivery',action:'Delivery head prepares delivery'},
 {id:'client-cancelled',label:'Cancelled by client',action:'Review the project record'},
 {id:'closed',label:'Closed',action:'Review the project record'},
] as const;
export type ProjectStage=typeof projectStages[number]['id'];
export function projectStage(p:ProjectProgress):ProjectStage{
 if(p.sales_status==='cancelled'&&p.client_cancelled_at)return 'client-cancelled';
 if(['cancelled','lost','closed'].includes(p.sales_status))return 'closed';
 if(p.workflow_status==='final_payment_requested')return 'final-payment';
 if(p.workflow_status==='final_payment_received')return 'delivery';
 if(p.sales_status==='transferred_to_operations'&&p.status==='Production')return 'operations';
 if(['contract_signed','transferred_to_operations'].includes(p.sales_status))return 'handoff';
 if(p.sales_status==='contract_generated')return 'contract-signature';
 if(p.sales_status==='quotation_approved')return 'contract-preparation';
 if(p.sales_status==='quotation_in_progress')return 'quotation-response';
 if(p.sales_status==='ready_for_quotation')return 'quotation-preparation';
 if(p.measurement_delayed)return 'measurement-delayed';
 return p.structure_readiness==='ready'?'measurements':'site';
}
export function stageDetails(p:ProjectProgress){return projectStages.find(s=>s.id===projectStage(p))!;}
export function needsSalesFollowUp(p:ProjectProgress){return !['handoff','operations','final-payment','delivery','closed','client-cancelled'].includes(projectStage(p));}
export function projectLink(p:ProjectProgress&{id:string},canUseCRM=true){
 const stage=projectStage(p);
 if(stage==='measurement-delayed')return canUseCRM?`/mini-crm#project-${p.id}`:`/initial-measurements/${p.id}`;
 if(stage==='client-cancelled')return canUseCRM?`/projects#project-${p.id}`:`/initial-measurements/${p.id}`;
 if(stage==='site')return canUseCRM?`/mini-crm#project-${p.id}`:`/projects#project-${p.id}`;
 if(!canUseCRM||['measurements','measurement-delayed'].includes(stage))return `/initial-measurements/${p.id}`;
 if(['contract-signature','handoff','operations','final-payment','delivery'].includes(stage))return `/contract/${p.id}`;
 return `/quotation/${p.id}`;
}
