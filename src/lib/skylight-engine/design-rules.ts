import type {Pane,CutMode,V2} from './skylight';
import {centroid} from './geometry';

export const DIMENSION_TOLERANCE=.0001;
const bounds=(p:Pane)=>`${(p.width*100).toFixed(2)} × ${(p.height*100).toFixed(2)} سم`;
export function checkPaneSize(p:Pane,max:number){
 if(!Number.isFinite(p.width)||!Number.isFinite(p.height)||p.width<=0||p.height<=0)throw Error(`أبعاد قص اللوح ${p.id} غير صالحة.`);
 if(Math.max(p.width,p.height)>max+1e-7)throw Error(`اللوح ${p.id} (${bounds(p)}) يتجاوز حد ${(max*100).toFixed(0)} × ${(max*100).toFixed(0)} سم. لا يمكن اعتماد التقطيع الحالي.`);
}
export type RoofSymmetry={origin:V2;direction:V2;label:string};
function samePolygon(a:V2[],b:V2[]){
 if(a.length!==b.length)return false;
 const near=(p:V2,q:V2)=>Math.hypot(p[0]-q[0],p[1]-q[1])<=DIMENSION_TOLERANCE;
 for(let start=0;start<b.length;start++)if(near(a[0],b[start]))for(const sign of [1,-1])if(a.every((p,i)=>near(p,b[(start+sign*i+b.length)%b.length])))return true;
 return false;
}
const mean=(p:V2[]):V2=>[p.reduce((s,v)=>s+v[0],0)/p.length,p.reduce((s,v)=>s+v[1],0)/p.length];
const bucket=(p:V2)=>[Math.floor(p[0]/DIMENSION_TOLERANCE),Math.floor(p[1]/DIMENSION_TOLERANCE)];
export function checkRoofSymmetry(panes:Pane[],boundary:V2[],mode:CutMode):RoofSymmetry|undefined{
 if(mode==='custom')return;
 const polygons=panes.filter(p=>p.group==='roof').map(p=>(p.framePolygon??p.polygon).map(v=>[v[0],v[1]] as V2));
 if(!polygons.length)throw Error('لا يوجد سطح لفحص التناظر.');
 const origin=centroid(boundary),directions:V2[]=[[0,1],[1,0]],seen=new Set(['0,1','1,0']);
 for(let i=0;i<boundary.length;i++)for(const p of [boundary[i],[(boundary[i][0]+boundary[(i+1)%boundary.length][0])/2,(boundary[i][1]+boundary[(i+1)%boundary.length][1])/2] as V2]){
  let dx=p[0]-origin[0],dy=p[1]-origin[1];const len=Math.hypot(dx,dy);if(len<1e-8)continue;
  if(dx< -1e-8||Math.abs(dx)<1e-8&&dy<0){dx=-dx;dy=-dy;}const u:V2=[dx/len,dy/len],key=u.map(v=>v.toFixed(7)).join(',');
  if(!seen.has(key)){seen.add(key);directions.push(u);}
 }
 const tiles=new Map<string,V2[][]>();for(const p of polygons){const key=bucket(mean(p)).join(',');const group=tiles.get(key)??[];group.push(p);tiles.set(key,group);}
 for(const direction of directions){
  const reflect=(p:V2):V2=>{const x=p[0]-origin[0],y=p[1]-origin[1],dot=x*direction[0]+y*direction[1];return[origin[0]+2*dot*direction[0]-x,origin[1]+2*dot*direction[1]-y];};
  if(!samePolygon(boundary.map(reflect),boundary))continue;
  const valid=polygons.every(p=>{const mirrored=p.map(reflect),[bx,by]=bucket(mean(mirrored));for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)if((tiles.get(`${bx+dx},${by+dy}`)??[]).some(q=>samePolygon(mirrored,q)))return true;return false;});
  if(valid)return{origin,direction,label:Math.abs(direction[0])<1e-7?'تناظر يمين / يسار':Math.abs(direction[1])<1e-7?'تناظر أمام / خلف':'تناظر حول محور مائل'};
 }
 throw Error('شبكة سطح السكايلايت غير متناظرة بالشكل حول محور الفتحة. المقاسات المختلفة مسموحة، لكن كل قطعة تحتاج قطعة مقابلة بالانعكاس في الشبكة. الأجناب والواجهات خارج هذا الشرط.');
}
