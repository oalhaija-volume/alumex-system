import type {Project,V2,V3,Quantity} from './skylight';
import {area,cleanPolygon,verticalIntervals} from './geometry';
import {polygonAngles,cornerLabel} from './opening';
export type CurbSpec={height:number;width:number;material:'concrete'|'steel'|'aluminium'};
export type Curb={spec:CurbSpec;top:number;bottom:number;inner:V2[];outer:V2[];center:V2[];faces:V3[][];innerPerimeter:number;outerPerimeter:number;centerLength:number;topArea:number;volume:number;verticalArea:number;corners:{id:string;angle:number;bisector:number;sawFromSquare:number}[]};
export const curbMaterials={concrete:'قاعدة خرسانية',steel:'إطار قاعدة حديد',aluminium:'إطار قاعدة ألمنيوم'};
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
export function curbQuantities(c:Curb):Quantity[]{return[
 c.spec.material==='concrete'?{id:'curbConcrete',label:'Concrete Curb',ar:'حجم القاعدة الخرسانية',unit:'m³',value:c.volume,basis:'حلقة خارج الفتحة: (مساحة الحد الخارجي − مساحة الفتحة) × ارتفاع القاعدة. التسليح والمثبتات حسب التفصيل الإنشائي.',provisional:false}:{id:'curbFrame',label:c.spec.material==='steel'?'Steel Base Frame':'Aluminium Base Frame',ar:'إطار القاعدة المعدني',unit:'m',value:c.centerLength,basis:'طول محور إطار القاعدة المستقل؛ لا يضاف إلى بروفيلات السكايلايت. القطاع والوزن والتدعيم حسب اعتماد النظام.',provisional:true},
 {id:'curbCapping',label:'Base Capping / Waterproofing',ar:'مساحة أعلى القاعدة للعزل والتغطية',unit:'m²',value:c.topArea,basis:'مساحة الحلقة العلوية الهندسية؛ اللفات والمردات الإضافية حسب تفصيل العزل.',provisional:true},
 {id:'curbFlashing',label:'External Base Flashing',ar:'محيط القاعدة الخارجي للفلاشينغ',unit:'m',value:c.outerPerimeter,basis:'محيط القاعدة الخارجي فقط؛ لا يعاد احتسابه كسيليكون T. عرض الفلاشينغ يحدد في تفاصيل التنفيذ.',provisional:true},
 ];}

export function curbSection(c:Curb,x:number):[number,number][]{
 const holes=verticalIntervals(c.inner,x),out:[number,number][]=[];for(const [a,b]of verticalIntervals(c.outer,x)){let pieces:[number,number][]=[[a,b]];for(const [lo,hi]of holes){const next:[number,number][]=[];for(const [p,q]of pieces){if(hi<=p||lo>=q)next.push([p,q]);else{if(lo>p)next.push([p,lo]);if(hi<q)next.push([hi,q]);}}pieces=next;}out.push(...pieces);}return out;
}
