import type {Design,Member,V3} from './skylight';
import {profileLayers,type FinishLayer} from './finishes';
import {profileBasis,profileSolid,profileSectionSolid,type EndPlane} from './profile-mesh';
import {layerSection} from './profile-sections';

const dot=(a:V3,b:V3)=>a.reduce((s,v,i)=>s+v*b[i],0);
const sub=(a:V3,b:V3)=>a.map((v,i)=>v-b[i]) as V3;
const unit=(a:V3)=>{const n=Math.hypot(...a);return a.map(v=>v/n) as V3;};
const key=(a:V3)=>a.map(v=>Math.round(v*1e6)/1e6).join(',');
const straight=(m:Member)=>!m.curved&&!(m.path&&m.path.length>2);
export type CutEnd=EndPlane&{kind:'square'|'miter'|'butt'|'detail';angle:number|null;partner?:string};
export type ProfileCuts={a:CutEnd;b:CutEnd;curved:boolean};
type Node={m:Member;end:'a'|'b';point:V3;inward:V3;normal:V3};
function endCut(point:V3,normal:V3,kind:CutEnd['kind'],direction:V3,partner?:string):CutEnd{
 return{point,normal,kind,angle:kind==='detail'?null:Math.asin(Math.min(1,Math.abs(dot(normal,direction))))*180/Math.PI,partner};
}
// Presentation geometry only. Axis lengths, stock plans and fabrication quantities are untouched.
export function profileCutMap(d:Pick<Design,'members'|'imported'|'company'>):Map<string,ProfileCuts>{
 const result=new Map<string,ProfileCuts>(),nodes=new Map<string,Node[]>();
 for(const m of d.members){
  const path=m.path??[m.a,m.b],u=unit(sub(path[1],path[0])),v=unit(sub(path.at(-1)!,path.at(-2)!)),kind=d.imported||!straight(m)?'detail':'square';
  result.set(m.id,{a:endCut(m.a,u,kind,u),b:endCut(m.b,v,kind,v),curved:!straight(m)});
  if(d.imported||!straight(m)||m.kind==='t'||m.kind==='edge')continue;
  const basis=profileBasis(m,m.a,m.b);
  for(const end of ['a','b'] as const){const point=m[end],inward=end==='a'?basis.direction:basis.direction.map(v=>-v) as V3,node={m,end,point,inward,normal:basis.normal},list=nodes.get(key(point))??[];list.push(node);nodes.set(key(point),list);}
 }
 if(d.imported)return result;
 const matches=(node:Node)=>{
  const unique=new Map<string,{node:Node;normal:V3}>();
  for(const other of nodes.get(key(node.point))??[]){
   if(other.m.id===node.m.id||other.m.kind!==node.m.kind||Math.abs(dot(node.inward,other.inward))>1-1e-7)continue;
   const n=unit(sub(node.inward,other.inward)),reflected=node.normal.map((v,i)=>v-2*dot(node.normal,n)*n[i]) as V3;
   if(dot(reflected,other.normal)<1-1e-10)continue;
   unique.set(key(other.inward)+'|'+key(other.normal),{node:other,normal:n});
  }
  return [...unique.values()];
 };
 for(const list of nodes.values())for(const node of list){
  const options=matches(node);
  if(options.length===1&&matches(options[0].node).length===1){const other=options[0];result.get(node.m.id)![node.end]=endCut(node.point,other.normal,'miter',node.inward,other.node.m.id);}
  else if(options.length>0||(nodes.get(key(node.point))??[]).some(n=>n.m.id!==node.m.id&&Math.abs(dot(n.inward,node.inward))<1-1e-7)){result.get(node.m.id)![node.end].kind='detail';result.get(node.m.id)![node.end].angle=null;}
 }
 // A trimmed T ends against the side face of the receiving M, not a bisector at its axis.
 const ms=d.members.filter(m=>m.kind==='m'&&straight(m));
 for(const t of d.members.filter(m=>m.kind==='t'&&straight(m)&&m.joints)){
  const {direction:u,normal}=profileBasis(t,t.a,t.b);
  for(const [i,end]of (['a','b'] as const).entries()){
   const joint=t.joints![i];let best:{m:Member;n:V3;trim:number}|undefined;
   for(const m of ms){const v=unit(sub(m.b,m.a)),s=dot(sub(joint,m.a),v);if(s< -1e-6||s>m.length+1e-6||Math.hypot(...sub(sub(joint,m.a),v.map(x=>x*s) as V3))>1e-6||Math.abs(dot(v,normal))>1e-5)continue;
    const projected=u.map((x,i)=>x-dot(u,v)*v[i]) as V3,sin=Math.hypot(...projected);if(sin<.08)continue;const trim=d.company.face/200/sin;if(!best||trim>best.trim+1e-8||Math.abs(trim-best.trim)<1e-8&&m.group===t.group)best={m,n:unit(projected),trim};
   }
   if(best&&Math.abs(Math.hypot(...sub(t[end],joint))-best.trim)<1e-5)result.get(t.id)![end]=endCut(t[end],best.n,'butt',u,best.m.id);
  }
 }
 // Very short or crowded junctions retain their rectangular envelope pending a joint detail.
 for(const m of d.members.filter(straight)){
  const layers=profileLayers(m,d.company.face/100),outerTop=Math.max(...layers.map(l=>l.top)),outerBottom=Math.min(...layers.map(l=>l.top-l.depth));
  const cuts=result.get(m.id)!,basis=profileBasis(m,m.a,m.b),faces=profileSolid(m,m.a,m.b,m.faceWidth??d.company.face/100,outerTop-outerBottom,outerTop,cuts),top=faces[0],bottom=faces[1],margin=Math.max(.3,d.company.face/25);
  const runs:[[V3[],number,number],[V3[],number,number],[V3[],number,number],[V3[],number,number]]=[[top,0,1],[top,3,2],[bottom,0,3],[bottom,1,2]];
  if(runs.some(([face,a,b])=>dot(sub(face[b],face[a]),basis.direction)<=1e-5)||faces.flat().some(v=>!v.every(Number.isFinite)||dot(sub(v,m.a),basis.direction)<-margin||dot(sub(v,m.b),basis.direction)>margin)){cuts.a=endCut(m.a,basis.direction,'detail',basis.direction);cuts.b=endCut(m.b,basis.direction,'detail',basis.direction);}
 }
 for(const m of d.members.filter(straight))for(const end of ['a','b'] as const){
  const cut=result.get(m.id)![end];if(cut.kind!=='miter')continue;
  const mate=result.get(cut.partner!);if(!mate||![mate.a,mate.b].some(e=>e.kind==='miter'&&Math.hypot(...sub(e.point,cut.point))<2e-6&&Math.abs(dot(e.normal,cut.normal))>1-1e-6))result.get(m.id)![end]=endCut(m[end],profileBasis(m,m.a,m.b).direction,'detail',profileBasis(m,m.a,m.b).direction);
 }
 return result;
}

export function profileLayerFaces(m:Member,layer:FinishLayer,cuts?:ProfileCuts):V3[][]{
 const path=m.path??[m.a,m.b],faces:V3[][]=[],section=layerSection(layer);
 for(let i=0;i<path.length-1;i++){
  const u=unit(sub(path[i+1],path[i])),at=(j:number):EndPlane=>({point:path[j],normal:j===0?u:j===path.length-1?u:unit(unit(sub(path[j],path[j-1])).map((v,k)=>v+unit(sub(path[j+1],path[j]))[k]) as V3)});
  const ends={a:i===0&&cuts?cuts.a:at(i),b:i===path.length-2&&cuts?cuts.b:at(i+1)};
  faces.push(...(section?profileSectionSolid(m,path[i],path[i+1],section,layer.top,ends,{a:i===0,b:i===path.length-2}):profileSolid(m,path[i],path[i+1],layer.width,layer.depth,layer.top,ends)));
 }
 return faces;
}

// Lightweight exterior envelope for the software overview. Detailed sections and
// manufacturing exports continue to use profileLayerFaces with the full section.
export function profilePreviewFaces(m:Member,layer:FinishLayer,cuts?:ProfileCuts):V3[][]{
 return profileLayerFaces(m,{...layer,section:undefined},cuts);
}

// Match the two separately cut pieces of each low-eave M run by its shared joint.
export function lowEavePartners(d:Design):Map<string,string>{
 const result=new Map<string,string>();if(d.imported||d.project.heightMode!=='slope')return result;
 const posts=new Map(d.members.filter(m=>m.group==='low'&&m.kind==='m'&&straight(m)&&Math.hypot(m.a[0]-m.b[0],m.a[1]-m.b[1])<1e-7).map(m=>[key(m.a[2]>m.b[2]?m.a:m.b),m.id]));
 for(const m of d.members)if(m.group==='roof'&&m.kind==='m'&&straight(m)&&Math.abs(m.a[1]-m.b[1])>1e-7){
  const id=posts.get(key(m.a))??posts.get(key(m.b));if(id){result.set(m.id,id);result.set(id,m.id);}
 }
 return result;
}
