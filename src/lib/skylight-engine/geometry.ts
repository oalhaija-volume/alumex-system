import type {V2,V3} from './skylight';
export const distance=(a:V3,b:V3)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
export const signedArea=(p:V2[])=>p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-a[1]*b[0]},0)/2;
export const area=(p:V2[])=>Math.abs(signedArea(p));
export function centroid(poly:V2[]):V2{
 const a=signedArea(poly);if(Math.abs(a)<1e-10)throw Error('محيط الفتحة عديم المساحة.');
 let x=0,y=0;for(let i=0;i<poly.length;i++){const p=poly[i],q=poly[(i+1)%poly.length],c=p[0]*q[1]-q[0]*p[1];x+=(p[0]+q[0])*c;y+=(p[1]+q[1])*c;}
 return [x/(6*a),y/(6*a)];
}
export function cleanPolygon(p:V2[]):V2[]{
 let q=p.filter((v,i)=>i===0||Math.hypot(v[0]-p[i-1][0],v[1]-p[i-1][1])>1e-8);
 if(q.length>1&&Math.hypot(q[0][0]-q.at(-1)![0],q[0][1]-q.at(-1)![1])<1e-8)q.pop();
 q=q.filter((b,i)=>{if(q.length<4)return true;const a=q[(i+q.length-1)%q.length],c=q[(i+1)%q.length];return Math.abs((b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]))>1e-10;});
 return signedArea(q)<0?q.reverse():q;
}
export function clipPlane(poly:V2[],nx:number,ny:number,c:number):V2[]{
 const out:V2[]=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=nx*a[0]+ny*a[1]-c,db=nx*b[0]+ny*b[1]-c;if(da>=-1e-9)out.push(a);if((da>1e-9&&db< -1e-9)||(da< -1e-9&&db>1e-9)){const t=da/(da-db);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}}return cleanPolygon(out);
}
export function clipConvex(p:V2[],boundary:V2[]):V2[]{let q=p;const b=cleanPolygon(boundary);for(let i=0;i<b.length&&q.length>=3;i++){const a=b[i],v=b[(i+1)%b.length],dx=v[0]-a[0],dy=v[1]-a[1];q=clipPlane(q,-dy,dx,-dy*a[0]+dx*a[1]);}return q;}
export function insetPolygon(p:V2[],amount:number):V2[]{let q=cleanPolygon(p);const b=q;for(let i=0;i<b.length&&q.length>=3;i++){const a=b[i],v=b[(i+1)%b.length],dx=v[0]-a[0],dy=v[1]-a[1],l=Math.hypot(dx,dy);if(l>1e-9)q=clipPlane(q,-dy/l,dx/l,(-dy*a[0]+dx*a[1])/l+amount);}return q;}
export function allowance(p:V2[],bite:number):V2[]{const xs=p.map(v=>v[0]),ys=p.map(v=>v[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys),cx=(x0+x1)/2,cy=(y0+y1)/2;if(x1-x0<1e-9||y1-y0<1e-9)return[];return p.map(([x,y])=>[cx+(x-cx)*(1+bite/(x1-x0)),cy+(y-cy)*(1+bite/(y1-y0))]);}
export function triangulate(poly:V2[]):V2[][]{
 const p=cleanPolygon(poly),ids=p.map((_,i)=>i),out:V2[][]=[];let guard=0;
 const cross=(a:V2,b:V2,c:V2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const inside=(a:V2,b:V2,c:V2,v:V2)=>cross(a,b,v)>=-1e-10&&cross(b,c,v)>=-1e-10&&cross(c,a,v)>=-1e-10;
 while(ids.length>3&&guard++<p.length*p.length){let removed=false;for(let j=0;j<ids.length;j++){const ia=ids[(j+ids.length-1)%ids.length],ib=ids[j],ic=ids[(j+1)%ids.length],a=p[ia],b=p[ib],c=p[ic];if(cross(a,b,c)<=1e-10)continue;if(ids.some(i=>i!==ia&&i!==ib&&i!==ic&&inside(a,b,c,p[i])))continue;out.push([a,b,c]);ids.splice(j,1);removed=true;break;}if(!removed)throw Error('محيط CAD متقاطع أو غير صالح؛ استخدم Polyline مغلقاً بسيطاً.');}
 if(ids.length===3)out.push(ids.map(i=>p[i]));return out;
}
export function isConvex(p:V2[]):boolean{const q=cleanPolygon(p);return q.every((b,i)=>{const a=q[(i+q.length-1)%q.length],c=q[(i+1)%q.length];return (b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0])>=-1e-9});}
export function pointInPolygon(p:V2[],v:V2):boolean{let yes=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const a=p[i],b=p[j];if((a[1]>v[1])!==(b[1]>v[1])&&v[0]<(b[0]-a[0])*(v[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;}return yes;}
export function verticalIntervals(p:V2[],x:number):[number,number][]{const ys:number[]=[];for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];if(Math.abs(b[0]-a[0])<1e-9){if(Math.abs(x-a[0])<1e-8)ys.push(a[1],b[1]);}else if(x>=Math.min(a[0],b[0])-1e-9&&x<=Math.max(a[0],b[0])+1e-9)ys.push(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]));}const unique=[...new Set(ys.map(y=>+y.toFixed(9)))].sort((a,b)=>a-b),out:[number,number][]=[];for(let i=0;i<unique.length-1;i++){const a=unique[i],b=unique[i+1];if(b-a>1e-8&&(pointInPolygon(p,[x,(a+b)/2])||p.some((v,j)=>Math.abs(v[0]-x)<1e-8&&Math.abs(p[(j+1)%p.length][0]-x)<1e-8)))out.push([a,b]);}return out;}
export function localPlane(poly:V3[]){
 const o=poly[0],sub=(a:V3,b:V3):V3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],cross=(a:V3,b:V3):V3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=(a:V3):V3=>{const l=Math.hypot(...a);return a.map(v=>v/l) as V3},dot=(a:V3,b:V3)=>a.reduce((s,v,i)=>s+v*b[i],0);
 let n:V3=[0,0,0];for(let i=1;i<poly.length-1;i++){const face=cross(sub(poly[i],o),sub(poly[i+1],o));n=n.map((v,j)=>v+face[j]) as V3;}if(Math.hypot(...n)<1e-9)throw Error('لوح زجاج عديم المساحة.');n=unit(n);
 // Align the fabrication X axis with world X where possible (slope rectangles keep their exact dimensions).
 const ref:V3=Math.abs(n[0])<.98?[1,0,0]:[0,1,0],u=unit(sub(ref,n.map(v=>v*dot(ref,n)) as V3)),v=unit(cross(n,u));
 const to2=(p:V3):V2=>{const d=sub(p,o);return[dot(d,u),dot(d,v)]};
 const map=([x,y]:V2):V3=>[o[0]+x*u[0]+y*v[0],o[1]+x*u[1]+y*v[1],o[2]+x*u[2]+y*v[2]];
 const flat=poly.every(p=>Math.abs(dot(sub(p,o),n))<1e-5);return {poly:cleanPolygon(poly.map(to2)),map,to2,normal:n,flat};
}

// A fabrication rectangle is measured on the pane's own plane, never its plan projection.
// Pick a repeatable edge-aligned orientation, independent of rotations/reflections of the pane.
export function fabricationPlane(poly:V3[]){
 const base=localPlane(poly);let angle=0,best=Infinity,bestArea=Infinity;
 for(let i=0;i<base.poly.length;i++){
  const a=base.poly[i],b=base.poly[(i+1)%base.poly.length],theta=Math.atan2(b[1]-a[1],b[0]-a[0]);
  const rotated=base.poly.map(([x,y])=>[x*Math.cos(theta)+y*Math.sin(theta),-x*Math.sin(theta)+y*Math.cos(theta)]);
  const w=Math.max(...rotated.map(p=>p[0]))-Math.min(...rotated.map(p=>p[0])),h=Math.max(...rotated.map(p=>p[1]))-Math.min(...rotated.map(p=>p[1])),score=Math.max(w,h);
  if(score<best-1e-8||Math.abs(score-best)<1e-8&&w*h<bestArea-1e-8){best=score;bestArea=w*h;angle=theta+(h>w+1e-8?Math.PI/2:0);}
 }
 const c=Math.cos(angle),s=Math.sin(angle),to2=(p:V3):V2=>{const [x,y]=base.to2(p);return[x*c+y*s,-x*s+y*c];},map=([x,y]:V2):V3=>base.map([x*c-y*s,x*s+y*c]);
 return {...base,poly:cleanPolygon(poly.map(to2)),to2,map};
}
