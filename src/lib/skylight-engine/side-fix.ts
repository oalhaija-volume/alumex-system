import type {Project,Design,Member,V2,V3} from './skylight';
import {cleanPolygon} from './geometry';
import {selectedEnclosureSides} from './enclosure';

// Editable face width, not a measurement taken from the reference photo.
export const sideFixFace=(p:Project,outerFace=5,bite=1.5)=>p.sideFixFace??Math.min(outerFace,Math.max(2,bite+.5));
export const usesSideFix=(p:Project)=>(p.heightMode??'slope')==='slope'&&p.opening!=='circle';
export const sideUsesFix=(p:Project,side:Member['group'])=>usesSideFix(p)&&(side==='left'||side==='right');
export function validateFixMembers(p:Project,members:Member[]){
 if(members.some(m=>m.kind==='fix'&&!sideUsesFix(p,m.group)))throw Error('مقطع FIX 4500 بين فريم السكايلايت والزجاج في أجناب سلوب الميل فقط. راجع نوع التصميم وتصنيف طبقات CAD؛ السقف والواجهتان في السلوب تستخدم M/T، وباقي الأشكال تستخدم M فقط.');
}
export function validateSideFix(p:Project){
 if(!usesSideFix(p)||!selectedEnclosureSides(p).some(side=>side==='left'||side==='right'))return;
 if(p.sideFixFace!==undefined&&(!Number.isFinite(p.sideFixFace)||p.sideFixFace<.5||p.sideFixFace>15))throw Error('عرض وجه فريم 4500 بين 0.5 و15 سم.');
}
// Complete CAD coordinates remain authoritative. Retire the old normal-direction native offset.
export function normalizeSideFix(p:Project):Project{
 const {sideFixFace:face,...withoutFace}=p,applicable=usesSideFix(p)?p:withoutFace;void face;
 if(applicable.cad?.mode==='model')return applicable;
 const {sideFixSetback:retiredSetback,...rest}=applicable;void retiredSetback;return rest;
}
export function sideFixElevation(d:Design){
 if(d.imported||!usesSideFix(d.project))return null;
 for(const side of ['right','left'] as const){
  const members=d.members.filter(m=>m.group===side),bottom=members.find(m=>m.role==='الإطار الخارجي · سفلي');
  if(!bottom)continue;
  const span=Math.hypot(bottom.b[0]-bottom.a[0],bottom.b[1]-bottom.a[1]),u=[(bottom.b[0]-bottom.a[0])/span,(bottom.b[1]-bottom.a[1])/span],origin=bottom.a;
  const map=(p:V3):V2=>[(p[0]-origin[0])*u[0]+(p[1]-origin[1])*u[1],p[2]-origin[2]];
  const onPlane=(p:V3)=>Math.abs((p[0]-origin[0])*u[1]-(p[1]-origin[1])*u[0])<1e-6;
  const local=members.filter(m=>onPlane(m.a)&&onPlane(m.b)),tops=local.filter(m=>m.role?.startsWith('الإطار الخارجي · علوي'));
  if(!tops.length)continue;
  const top=tops.flatMap(m=>[map(m.a),map(m.b)]).sort((a,b)=>b[0]-a[0]);
  const outer=cleanPolygon([[0,0],[span,0],...top]),ring=local.filter(m=>m.kind==='fix'&&m.role==='الإطار الداخلي 4500'),inner=cleanPolygon(ring.map(m=>map(m.a)));
  if(outer.length<3||inner.length<3)continue;
  return {side,outer,inner,dividers:local.filter(m=>m.kind==='fix'&&m.role!=='الإطار الداخلي 4500').map(m=>[map(m.a),map(m.b)] as [V2,V2]),panes:d.panes.filter(p=>p.group===side&&p.polygon.every(onPlane)).map(p=>p.polygon.map(map)),outerFace:d.company.face/100,fixFace:sideFixFace(d.project,d.company.face,d.company.bite)/100};
 }
 return null;
}
