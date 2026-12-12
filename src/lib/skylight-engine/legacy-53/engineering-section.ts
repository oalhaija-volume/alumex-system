import type {Design,V3} from './skylight';
import {localPlane,triangulate} from './geometry';
import {arcSegments} from './curves';
import {curvePoint} from './surface-layout';

// Slice actual roof-frame polygons with x = cutX. Do not invent a roof line
// when imported geometry has no intersection with the requested cut.
export function roofSectionSegments(d:Design,cutX:number):[V3,V3][]{
 const curve=d.imported?undefined:d.members.find(m=>m.group==='roof'&&m.curve)?.curve;
 if(curve){
  const n=arcSegments(curve.radius,curve.theta1-curve.theta0,curve.sampling),points=Array.from({length:n+1},(_,i)=>curvePoint(curve,cutX,curve.theta0+(curve.theta1-curve.theta0)*i/n));
  return points.slice(1).map((p,i)=>[points[i],p]);
 }
 const polygons=d.imported?d.panes.filter(p=>p.group==='roof').map(p=>p.polygon):d.roofFramePolygons;
 const result:[V3,V3][]=[],seen=new Set<string>(),eps=1e-8;
 for(const polygon of polygons){
  if(polygon.length<3)continue;const plane=localPlane(polygon);
  for(const tri of triangulate(plane.poly).map(t=>t.map(plane.map))){
   const hits:V3[]=[];const add=(p:V3)=>{if(!hits.some(q=>Math.hypot(...p.map((v,i)=>v-q[i]))<eps))hits.push(p);};
   for(let i=0;i<3;i++){const a=tri[i],b=tri[(i+1)%3],da=a[0]-cutX,db=b[0]-cutX;if(Math.abs(da)<eps)add([cutX,a[1],a[2]]);if(Math.abs(db)<eps)add([cutX,b[1],b[2]]);if(da*db<0){const t=da/(da-db);add([cutX,a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])]);}}
   if(hits.length<2)continue;let a=hits[0],b=hits[1],best=0;for(const p of hits)for(const q of hits){const dist=Math.hypot(p[1]-q[1],p[2]-q[2]);if(dist>best){a=p;b=q;best=dist;}}
   if(best<eps)continue;const key=[a,b].map(v=>v.map(n=>n.toFixed(7)).join(',')).sort().join('|');if(!seen.has(key)){seen.add(key);result.push([a,b]);}
  }
 }
 return result;
}
