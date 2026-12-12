import type {Member,V3,V2} from './skylight';
import type {ProfileSection} from './profile-sections';
const unit=(v:V3):V3=>{const l=Math.hypot(...v);return v.map(n=>n/l) as V3;};
export function profileBasis(m:Member,a:V3,b:V3){
 const direction=unit(b.map((v,i)=>v-a[i]) as V3);
 let normal:V3=m.verticalCurve?[(a[0]+b[0])/2-m.verticalCurve.centerX,(a[1]+b[1])/2-m.verticalCurve.centerY,0]:m.curve?[0,(a[1]+b[1])/2-m.curve.centerY,(a[2]+b[2])/2-m.curve.centerZ]:m.normal??(m.group==='roof'?[0,0,1]:m.group==='left'?[-1,0,0]:m.group==='right'?[1,0,0]:m.group==='low'?[0,-1,0]:[0,1,0]);
 let dot=normal.reduce((s,v,i)=>s+v*direction[i],0);if(Math.abs(dot)>.99){normal=Math.abs(direction[2])<.9?[0,0,1]:[0,1,0];dot=normal.reduce((s,v,i)=>s+v*direction[i],0);}
 normal=unit(normal.map((v,i)=>v-dot*direction[i]) as V3);
 const lateral=unit([direction[1]*normal[2]-direction[2]*normal[1],direction[2]*normal[0]-direction[0]*normal[2],direction[0]*normal[1]-direction[1]*normal[0]]);
 return {direction,normal,lateral};
}
export function profileFaces(m:Member,a:V3,b:V3,face:number,depth=.08):V3[][]{
 return profileSolid(m,a,b,face,depth);
}
export type EndPlane={point:V3;normal:V3};
export function profileSectionSolid(m:Member,a:V3,b:V3,section:ProfileSection,top=0,ends?:{a:EndPlane;b:EndPlane},caps={a:true,b:true}):V3[][]{
 const {direction,normal,lateral}=profileBasis(m,a,b);
 const point=(origin:V3,[x,h]:V2,end?:EndPlane):V3=>{
  const p=origin.map((v,i)=>v+x*lateral[i]+(h+top)*normal[i]) as V3;
  if(!end)return p;
  const den=end.normal.reduce((s,v,i)=>s+v*direction[i],0);
  if(Math.abs(den)<1e-6)return p;
  const shift=-end.normal.reduce((s,v,i)=>s+v*(p[i]-end.point[i]),0)/den;
  return p.map((v,i)=>v+shift*direction[i]) as V3;
 };
 const faces:V3[][]=[];
 // Holes remain open in both end faces. Every cap triangle lies in the actual end-cut plane.
 for(const triangle of section.triangles){if(caps.a)faces.push(triangle.map(v=>point(a,v,ends?.a)));if(caps.b)faces.push([...triangle].reverse().map(v=>point(b,v,ends?.b)));}
 for(const loop of [section.outer,...section.holes])for(let i=0;i<loop.length;i++){const q=loop[(i+1)%loop.length];faces.push([point(a,loop[i],ends?.a),point(b,loop[i],ends?.b),point(b,q,ends?.b),point(a,q,ends?.a)]);}
 return faces;
}
export function profileSolid(m:Member,a:V3,b:V3,face:number,depth:number,top=0,ends?:{a:EndPlane;b:EndPlane}):V3[][]{
 const {direction,normal,lateral}=profileBasis(m,a,b);
 const corner=(p:V3,s:number,h:number,end?:EndPlane)=>{
  const q=p.map((v,i)=>v+s*lateral[i]*face/2+h*normal[i]) as V3;
  if(end){const den=end.normal.reduce((v,n,i)=>v+n*direction[i],0);if(Math.abs(den)>1e-6){const shift=-end.normal.reduce((v,n,i)=>v+n*(q[i]-end.point[i]),0)/den;return q.map((v,i)=>v+shift*direction[i]) as V3;}}
  return q;
 };
 const upper=[corner(a,1,top,ends?.a),corner(b,1,top,ends?.b),corner(b,-1,top,ends?.b),corner(a,-1,top,ends?.a)],lower=[corner(a,1,top-depth,ends?.a),corner(b,1,top-depth,ends?.b),corner(b,-1,top-depth,ends?.b),corner(a,-1,top-depth,ends?.a)];
 return [upper,[lower[0],lower[3],lower[2],lower[1]],...upper.map((p,i)=>[p,lower[i],lower[(i+1)%4],upper[(i+1)%4]])];
}
