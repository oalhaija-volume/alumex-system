import type {Member,V3} from './skylight';
export const finishLabel=(m:Member)=>m.kind==='t'?'سليكون فقط':m.kind==='m'?(m.finish==='silicone'?'برشر + تشطيب سليكون':'برشر + كب ألمنيوم'):m.kind==='fix'?'تشطيب نظام FIX 4500':'حافة خاصة · يحدد تفصيلها';
export type FinishLayer={kind:'body'|'pressure'|'cap'|'silicone';width:number;depth:number;top:number;color:string;section?:'mullion'|'pressure'|'cap'};
// Pane geometry is the exterior glass face. Layer tops are offsets along
// the local outward normal, never world-Z offsets.
const T_SEAL_DEPTH_M=.003;
export const PROFILE_BODY_DEPTH_M=.10;
export const profileBodyDepth=(m:Pick<Member,'kind'>)=>m.kind==='t'?.06:m.kind==='m'?.10:.08;
export const profileFinishKey=(m:Member)=>[m.id,m.kind,m.group,...(m.path??[m.a,m.b]).flat().map(v=>Number(v.toFixed(6)))].join('|');
// Visual depth only; the reference contains no measured pressure-plate gauge.
export const PRESSURE_PROFILE_DEPTH_M=.01;
// Approximate depth from the C-cover photo, pending measured manufacturer dimensions.
export const CAP_PROFILE_DEPTH_M=.015;
export function profileLayers(m:Member,face:number,jointWidth=face):FinishLayer[]{
 face=m.faceWidth??face;
 const body:FinishLayer={kind:'body',width:face,depth:profileBodyDepth(m),top:m.kind==='t'?-T_SEAL_DEPTH_M:0,color:m.kind==='fix'?'#38434b':'#303b43',...((m.kind==='m'||m.kind==='t')?{section:'mullion' as const}:{})};
 if(m.kind==='t')return[body,{kind:'silicone',width:jointWidth,depth:T_SEAL_DEPTH_M,top:0,color:'#20272b'}];
 if(m.kind==='m')return[body,{kind:'pressure',section:'pressure',width:face,depth:PRESSURE_PROFILE_DEPTH_M,top:PRESSURE_PROFILE_DEPTH_M,color:'#67737b'},...(m.finish==='silicone'?[{kind:'silicone' as const,width:face,depth:.003,top:PRESSURE_PROFILE_DEPTH_M+.003,color:'#20272b'}]:[{kind:'cap' as const,section:'cap' as const,width:face,depth:CAP_PROFILE_DEPTH_M,top:PRESSURE_PROFILE_DEPTH_M+CAP_PROFILE_DEPTH_M,color:'#27333a'}])];
 return[body];
}
// Physical 3D union: peripheral T joints are not charged twice as perimeter sealant.
export function segmentUnionLength(segments:[V3,V3][]):number{
 const lines=new Map<string,[number,number][]>();
 for(const [a,b] of segments){const length=Math.hypot(...b.map((v,i)=>v-a[i]));if(length<1e-8)continue;let u=b.map((v,i)=>(v-a[i])/length) as V3;if(u.find(v=>Math.abs(v)>1e-8)!<0)u=u.map(v=>-v) as V3;const lo=a.reduce((s,v,i)=>s+v*u[i],0),hi=b.reduce((s,v,i)=>s+v*u[i],0),o=a.map((v,i)=>v-lo*u[i]),key=[...u,...o].map(v=>+v.toFixed(6)).join(',');const list=lines.get(key)??[];list.push([Math.min(lo,hi),Math.max(lo,hi)]);lines.set(key,list);}
 let sum=0;for(const list of lines.values()){list.sort((a,b)=>a[0]-b[0]);let [a,b]=list[0];for(const [lo,hi]of list.slice(1)){if(lo<=b+1e-7)b=Math.max(b,hi);else{sum+=b-a;a=lo;b=hi;}}sum+=b-a;}return sum;
}
