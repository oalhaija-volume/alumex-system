import type {Project,V2,V3,Quantity} from './skylight';
import {area,cleanPolygon,verticalIntervals} from './geometry';
import {polygonAngles,cornerLabel} from './opening';
export type CurbSpec={height:number;width:number;material:'concrete'|'steel'|'aluminium'|'other'};
export type Curb={spec:CurbSpec;top:number;bottom:number;inner:V2[];outer:V2[];center:V2[];faces:V3[][];innerPerimeter:number;outerPerimeter:number;centerLength:number;topArea:number;volume:number;verticalArea:number;corners:{id:string;angle:number;bisector:number;sawFromSquare:number}[];followsRoof?:boolean;topMax?:number;edgeLengths?:number[]};
export const curbMaterials={concrete:'قاعدة خرسانية',steel:'إطار قاعدة حديد',aluminium:'إطار قاعدة ألمنيوم',other:'مادة أخرى · حسب الموقع'};
export const curbSpec=(p:Project):CurbSpec=>({...{height:20,width:15,material:'concrete' as const},...p.curb});
export function validateCurb(p:Project){if(p.curb!==undefined&&(!p.curb||typeof p.curb!=='object'||Array.isArray(p.curb)))throw Error('بيانات قاعدة السكايلايت غير صالحة.');const c=curbSpec(p);if(!Number.isFinite(c.height)||c.height<5||c.height>200||!Number.isFinite(c.width)||c.width<3||c.width>100||!Object.hasOwn(curbMaterials,c.material))throw Error('القاعدة مطلوبة: ارتفاع بين 5 و200 سم، وعرض بين 3 و100 سم، ونوع مادة صالح.');}
function offset(poly:V2[],amount:number){
 const lines=poly.map((p,i)=>{const q=poly[(i+1)%poly.length],dx=q[0]-p[0],dy=q[1]-p[1],l=Math.hypot(dx,dy);return {p:[p[0]+dy/l*amount,p[1]-dx/l*amount] as V2,u:[dx/l,dy/l] as V2};});
 return lines.map((b,i)=>{const a=lines[(i+lines.length-1)%lines.length],cross=a.u[0]*b.u[1]-a.u[1]*b.u[0];if(Math.abs(cross)<1e-9)return b.p;const d=[b.p[0]-a.p[0],b.p[1]-a.p[1]],t=(d[0]*b.u[1]-d[1]*b.u[0])/cross;const q:V2=[a.p[0]+t*a.u[0],a.p[1]+t*a.u[1]];if(Math.hypot(q[0]-poly[i][0],q[1]-poly[i][1])>amount*20)throw Error('زاوية القاعدة شديدة الحدة. راجع محيط الفتحة أو عرض القاعدة.');return q;});
}
const perimeter=(poly:V2[])=>poly.reduce((s,p,i)=>s+Math.hypot(p[0]-poly[(i+1)%poly.length][0],p[1]-poly[(i+1)%poly.length][1]),0);
function crosses(a:V2,b:V2,c:V2,d:V2){const k=(p:V2,q:V2,r:V2)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);return k(a,b,c)*k(a,b,d)<-1e-12&&k(c,d,a)*k(c,d,b)<-1e-12;}
export function buildCurb(project:Project,boundary:V2[],top=0):Curb{
 validateCurb(project);const spec=curbSpec(project),inner=cleanPolygon(boundary),outer=offset(inner,spec.width/100),center=offset(inner,spec.width/200),h=spec.height/100;
 for(let i=0;i<outer.length;i++)for(let j=i+2;j<outer.length;j++){if(i===0&&j===outer.length-1)continue;if(crosses(outer[i],outer[(i+1)%outer.length],outer[j],outer[(j+1)%outer.length]))throw Error('عرض القاعدة ينتج تداخلاً عند أحد التجاويف. قلّل العرض أو راجع محيط الفتحة.');}
 const circle=project.opening==='circle'&&!project.cad,r=project.circleRadius??project.length/2,w=spec.width/100,topArea=circle?Math.PI*((r+w)**2-r*r):area(outer)-area(inner),innerPerimeter=circle?2*Math.PI*r:perimeter(inner),outerPerimeter=circle?2*Math.PI*(r+w):perimeter(outer),centerLength=circle?2*Math.PI*(r+w/2):perimeter(center),faces:V3[][]=[];
 if(topArea<=0)throw Error('محيط القاعدة غير صالح.');
 for(let i=0;i<inner.length;i++){const j=(i+1)%inner.length,a=inner[i],b=inner[j],c=outer[i],d=outer[j];faces.push([[...a,0],[...b,0],[...d,0],[...c,0]],[[...c,-h],[...d,-h],[...d,0],[...c,0]],[[...b,-h],[...a,-h],[...a,0],[...b,0]],[[...a,-h],[...c,-h],[...d,-h],[...b,-h]]);}
 const corners=circle?[]:polygonAngles(inner).map((angle,i)=>({id:cornerLabel(i),angle,bisector:angle/2,sawFromSquare:Math.abs(180-angle)/2}));
 for(const face of faces)for(const p of face)p[2]+=top;
 return{spec,top,bottom:top-h,inner,outer,center,faces,innerPerimeter,outerPerimeter,centerLength,topArea,volume:topArea*h,verticalArea:(innerPerimeter+outerPerimeter)*h,corners};
}

// A roof without glazed sides bears on a perimeter upstand whose top follows
// the actual eave. The bottom stays level at the specified minimum height.
export function followRoofCurb(c:Curb,roof:(p:V2)=>V3,roofPoints:V3[]):Curb{
 const faces:V3[][]=[],edgeLengths:number[]=[];let volume=0,topArea=0,verticalArea=0,centerLength=0,topMax=c.top;
 const bottom=c.bottom;
 const triArea=(a:V3,b:V3,d:V3)=>{const u=a.map((v,i)=>d[i]-v),v=a.map((v,i)=>b[i]-v);return Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;};
 for(let i=0;i<c.inner.length;i++){
  const j=(i+1)%c.inner.length,a=c.inner[i],b=c.inner[j],oa=c.outer[i],ob=c.outer[j],dx=b[0]-a[0],dy=b[1]-a[1],l2=dx*dx+dy*dy;edgeLengths[i]=0;
  const stations=[0,1];
  for(const p of roofPoints){const t=((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l2;if(t>1e-7&&t<1-1e-7&&Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)<1e-6)stations.push(t);}
  const lerp=(p:V2,q:V2,t:number):V2=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
  let ts=stations.sort((x,y)=>x-y).filter((t,k,v)=>!k||t-v[k-1]>1e-7);
  // Refine curved eaves until the midpoint deviation is at most 1 mm.
  const refined=[ts[0]],refine=(x:number,y:number,depth:number)=>{const mid=(x+y)/2,z0=roof(lerp(a,b,x))[2],z1=roof(lerp(a,b,y))[2],zm=roof(lerp(a,b,mid))[2];if(depth<10&&Math.abs(zm-(z0+z1)/2)>.001){refine(x,mid,depth+1);refine(mid,y,depth+1);}else refined.push(y);};
  for(let k=1;k<ts.length;k++)refine(ts[k-1],ts[k],0);ts=refined;
  for(let k=1;k<ts.length;k++){
   const t0=ts[k-1],t1=ts[k],p=lerp(a,b,t0),q=lerp(a,b,t1),r=lerp(oa,ob,t0),s=lerp(oa,ob,t1),z0=roof(p)[2],z1=roof(q)[2];
   if(!Number.isFinite(z0+z1)||Math.min(z0,z1)<bottom-1e-7)throw Error('مناسيب قاعدة الارتكاز غير صالحة.');
   topMax=Math.max(topMax,z0,z1);
   const A:V3=[...p,z0],B:V3=[...q,z1],C:V3=[...s,z1],D:V3=[...r,z0];
   faces.push([A,B,C,D],[[...r,bottom],[...s,bottom],C,D],[[...q,bottom],[...p,bottom],A,B],[[...p,bottom],[...r,bottom],[...s,bottom],[...q,bottom]]);
   topArea+=triArea(A,B,C)+triArea(A,C,D);
   volume+=area([p,q,s])*(z0+2*z1-3*bottom)/3+area([p,s,r])*(2*z0+z1-3*bottom)/3;
   const h=(z0+z1)/2-bottom,innerLen=Math.hypot(q[0]-p[0],q[1]-p[1]),outerLen=Math.hypot(s[0]-r[0],s[1]-r[1]);
   verticalArea+=(innerLen+outerLen)*h;const length=Math.hypot(((q[0]+s[0])-(p[0]+r[0]))/2,((q[1]+s[1])-(p[1]+r[1]))/2,z1-z0);centerLength+=length;edgeLengths[i]+=length;
  }
 }
 return {...c,faces,topMax,topArea,volume,verticalArea,centerLength,edgeLengths,followsRoof:true};
}
export function curbQuantities(c:Curb):Quantity[]{return[
 c.spec.material==='concrete'?{id:'curbConcrete',label:'Concrete Curb',ar:'حجم القاعدة الخرسانية',unit:'m³',value:c.volume,basis:c.followsRoof?'الحجم الهندسي لقاعدة يتبع أعلاها حافة السقف وأسفلها مستوٍ؛ التحقق والتسليح والمثبتات حسب التفصيل الإنشائي.':'حلقة خارج الفتحة: (مساحة الحد الخارجي − مساحة الفتحة) × ارتفاع القاعدة. التسليح والمثبتات حسب التفصيل الإنشائي.',provisional:false}:{id:'curbFrame',label:c.spec.material==='steel'?'Steel Base Frame':c.spec.material==='aluminium'?'Aluminium Base Frame':'Other Upstand',ar:c.spec.material==='other'?'طول قاعدة الارتكاز · مادة أخرى':'إطار القاعدة المعدني',unit:'m',value:c.centerLength,basis:'طول محور إطار القاعدة المستقل؛ لا يضاف إلى بروفيلات السكايلايت. القطاع والوزن والتدعيم حسب اعتماد النظام.',provisional:true},
 {id:'curbCapping',label:'Base Capping / Waterproofing',ar:'مساحة أعلى القاعدة للعزل والتغطية',unit:'m²',value:c.topArea,basis:'مساحة الحلقة العلوية الهندسية؛ اللفات والمردات الإضافية حسب تفصيل العزل.',provisional:true},
 {id:'curbFlashing',label:'External Base Flashing',ar:'محيط القاعدة الخارجي للفلاشينغ',unit:'m',value:c.outerPerimeter,basis:'محيط القاعدة الخارجي فقط؛ لا يعاد احتسابه كسيليكون T. عرض الفلاشينغ يحدد في تفاصيل التنفيذ.',provisional:true},
 ];}

export function curbSection(c:Curb,x:number):[number,number][]{
 const holes=verticalIntervals(c.inner,x),out:[number,number][]=[];for(const [a,b]of verticalIntervals(c.outer,x)){let pieces:[number,number][]=[[a,b]];for(const [lo,hi]of holes){const next:[number,number][]=[];for(const [p,q]of pieces){if(hi<=p||lo>=q)next.push([p,q]);else{if(lo>p)next.push([p,lo]);if(hi<q)next.push([hi,q]);}}pieces=next;}out.push(...pieces);}return out;
}
export function curbSectionProfiles(c:Curb,x:number):V2[][]{
 if(!c.followsRoof)return curbSection(c,x).map(([a,b])=>[[a,c.bottom],[b,c.bottom],[b,c.top],[a,c.top]]);
 const out:V2[][]=[];
 for(let i=0;i<c.faces.length;i+=4){const face=c.faces[i],hits:V2[]=[];
  for(let k=0;k<face.length;k++){const a=face[k],b=face[(k+1)%face.length],da=a[0]-x,db=b[0]-x;
   if(Math.abs(da)<1e-8)hits.push([a[1],a[2]]);
   if(da*db< -1e-16){const t=da/(da-db);hits.push([a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]);}
  }
  hits.sort((a,b)=>a[0]-b[0]);if(hits.length>1&&hits.at(-1)![0]-hits[0][0]>1e-8){const a=hits[0],b=hits.at(-1)!;out.push([[a[0],c.bottom],[b[0],c.bottom],b,a]);}
 }
 return out;
}
