import type {CadModel,Member,Pane,V3} from './skylight';
import {area,clipConvex,distance,localPlane,triangulate} from './geometry';
export type CadFinding={type:'duplicate'|'glass-overlap'|'profile-overlap'|'material-conflict';a:string;b:string;message:string;geometry:V3[][]};
export type CadAudit={duplicates:CadFinding[];issues:CadFinding[]};
export class CadAuditError extends Error{audit:CadAudit;constructor(audit:CadAudit){super(`تدقيق CAD: ${audit.issues.slice(0,3).map(i=>i.message).join('؛ ')}. راجع العناصر المحددة قبل حساب الكميات.`);this.audit=audit;}}
const pointKey=(p:V3)=>p.map(v=>v.toFixed(6)).join(',');
const polygonKey=(p:V3[])=>p.map(pointKey).sort().join('|');
const pathKey=(p:V3[])=>{const keys=p.map(pointKey),a=keys.join('|'),b=[...keys].reverse().join('|');return a<b?a:b;};
const name=(p:Member|Pane)=>`${p.id}${p.sourceLayer?` [${p.sourceLayer}]`:''}`;
export function auditCadModel(input:CadModel):{model:CadModel;audit:CadAudit}{
 const audit:CadAudit={duplicates:[...(input.audit?.duplicates??[])],issues:[]},members:Member[]=[],panes:Pane[]=[],memberKeys=new Map<string,Member>(),paneKeys=new Map<string,Pane>();
 const finding=(type:CadFinding['type'],a:Member|Pane,b:Member|Pane,message:string):CadFinding=>({type,a:name(a),b:name(b),message,geometry:[...([a,b].map(p=>'polygon'in p?p.polygon:p.path??[p.a,p.b]))]});
 for(const m of input.members){const path=m.path??[m.a,m.b],key=`${m.group}|${pathKey(path)}`,prior=memberKeys.get(key);if(prior){if(prior.kind===m.kind){audit.duplicates.push(finding('duplicate',prior,m,`محور مكرر ${name(m)}؛ احتُسب ${name(prior)} مرة واحدة`));continue;}audit.issues.push(finding('material-conflict',prior,m,`تصنيفان مختلفان على المحور نفسه: ${name(prior)} و${name(m)}`));}else memberKeys.set(key,m);members.push(m);}
 for(const p of input.panes){const key=polygonKey(p.polygon),prior=paneKeys.get(key);if(prior){if(prior.group===p.group){audit.duplicates.push(finding('duplicate',prior,p,`زجاج مكرر ${name(p)}؛ احتُسب ${name(prior)} مرة واحدة`));continue;}audit.issues.push(finding('material-conflict',prior,p,`لوح واحد مصنف ضمن مجموعتين: ${name(prior)} و${name(p)}`));}else paneKeys.set(key,p);panes.push(p);}
 if(panes.length>2600||members.length>18000)throw Error('عدد عناصر CAD يتجاوز حد التصميم.');
 const bounds=(points:V3[])=>[0,1,2].map(k=>[Math.min(...points.map(p=>p[k])),Math.max(...points.map(p=>p[k]))]);
 const glass=panes.map(p=>({p,box:bounds(p.polygon),plane:localPlane(p.polygon)})).sort((a,b)=>a.box[0][0]-b.box[0][0]);
 for(let i=0;i<glass.length&&audit.issues.length<80;i++)for(let j=i+1;j<glass.length&&glass[j].box[0][0]<=glass[i].box[0][1]+1e-6;j++){
  const a=glass[i],b=glass[j];if(a.box.some((v,k)=>v[1]<b.box[k][0]-1e-6||b.box[k][1]<v[0]-1e-6))continue;
  if(b.p.polygon.some(p=>Math.abs(p.reduce((s,v,k)=>s+(v-a.p.polygon[0][k])*a.plane.normal[k],0))>1e-5))continue;
  const bFlat=b.p.polygon.map(a.plane.to2),at=triangulate(a.plane.poly),bt=triangulate(bFlat);let overlap=0;
  for(const x of at)for(const y of bt)overlap+=area(clipConvex(x,y));
  if(overlap>1e-7)audit.issues.push(finding('glass-overlap',a.p,b.p,`تداخل زجاج ${name(a.p)} مع ${name(b.p)} بمساحة ${(overlap*1e4).toFixed(2)} سم²`));
  if(audit.issues.length>=80)break;
 }
 let candidatePairs=0;
 const lines=members.flatMap(source=>{const path=source.path??[source.a,source.b];return path.slice(1).map((b,i)=>{const m={...source,a:path[i],b,length:distance(path[i],b)};return{m,box:bounds([m.a,m.b]),source:source.id};});}).sort((a,b)=>a.box[0][0]-b.box[0][0]);
 for(let i=0;i<lines.length&&audit.issues.length<80;i++)for(let j=i+1;j<lines.length&&lines[j].box[0][0]<=lines[i].box[0][1]+1e-6;j++){
  if(++candidatePairs>2000000)throw Error('تدقيق محاور CAD كبير جداً؛ اعزل طبقات السكايلايت أو جزّئ الملف قبل اعتماده.');
  const a=lines[i].m,b=lines[j].m;if(a.group!==b.group||lines[i].source===lines[j].source)continue;
  if(lines[i].box.some((v,k)=>v[1]<lines[j].box[k][0]-1e-6||lines[j].box[k][1]<v[0]-1e-6))continue;
  const length=distance(a.a,a.b),u=a.b.map((v,k)=>(v-a.a[k])/length),project=(p:V3)=>p.reduce((s,v,k)=>s+(v-a.a[k])*u[k],0),s=project(b.a),t=project(b.b);
  if([b.a,b.b].some((p,index)=>Math.hypot(...p.map((v,k)=>v-a.a[k]-[s,t][index]*u[k]))>1e-6))continue;
  const overlap=Math.min(length,Math.max(s,t))-Math.max(0,Math.min(s,t));
  if(overlap>1e-6)audit.issues.push(finding('profile-overlap',a,b,`تراكب محوري جزئي بين ${name(a)} و${name(b)} بطول ${(overlap*1000).toFixed(2)} ملم`));
  if(audit.issues.length>=80)break;
 }
 const warnings=[...input.warnings];if(audit.duplicates.length)warnings.push(`تدقيق CAD: حُذف ${audit.duplicates.length} تكرار مطابق من الكميات مع الاحتفاظ بعنصر واحد لكل موضع ومادة.`);
 return{model:{...input,members,panes,warnings:[...new Set(warnings)],audit},audit};
}
export function assertCadClean(model:CadModel){const result=auditCadModel(model);if(result.audit.issues.length)throw new CadAuditError(result.audit);return result.model;}
