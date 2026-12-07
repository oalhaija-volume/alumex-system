import type {Project,V2} from './skylight';
import {area,cleanPolygon,isConvex} from './geometry';

export const cornerLabel=(i:number)=>i<26?String.fromCharCode(65+i):`P${i+1}`;
export function polygonAngles(poly:V2[]):number[]{
 const signed=poly.reduce((s,a,i)=>{const b=poly[(i+1)%poly.length];return s+a[0]*b[1]-a[1]*b[0]},0),orientation=signed<0?-1:1;
 return poly.map((b,i)=>{const a=poly[(i+poly.length-1)%poly.length],c=poly[(i+1)%poly.length],u=[a[0]-b[0],a[1]-b[1]],v=[c[0]-b[0],c[1]-b[1]],angle=Math.atan2(Math.abs(u[0]*v[1]-u[1]*v[0]),u[0]*v[0]+u[1]*v[1])*180/Math.PI;return orientation*(u[0]*v[1]-u[1]*v[0])>1e-10?360-angle:angle;});
}
export function openingSides(p:Project):number[]{
 if(p.openingSides&&(p.openingSurvey!=='regular'||!['rectangle','square'].includes(p.opening??'rectangle')))return [...p.openingSides];
 if(p.opening==='polygon'){const raw=p.polygonCount??8,n=Number.isInteger(raw)&&raw>=5&&raw<=32?raw:8,r=p.polygonRadius??Math.min(p.length,p.width)/2;return Array(n).fill(2*r*Math.sin(Math.PI/n));}
 if(p.opening==='triangle'){const side=Math.hypot(p.length/2,p.width);return[p.length,side,side];}
 const w=p.opening==='square'?p.length:p.width;return[p.length,w,p.length,w];
}
const equal=(a:number,b:number)=>Math.abs(a-b)<1e-8;
export function needsDiagonal(p:Project){const s=openingSides(p);return s.length===4&&(!equal(s[0],s[2])||!equal(s[1],s[3]));}
export function openingSurveyMode(p:Project):'regular'|'measured'{
 if(p.openingSurvey)return p.openingSurvey;
 return p.openingDiagonal!==undefined||needsDiagonal(p)?'measured':'regular';
}
function triangle(a:number,b:number,c:number):V2[]{
 if(a+b<=c+1e-8||a+c<=b+1e-8||b+c<=a+1e-8)throw Error('أضلاع المثلث غير صالحة: مجموع أي ضلعين يجب أن يكون أكبر من الضلع الثالث.');
 const x=(a*a+c*c-b*b)/(2*a),h2=c*c-x*x;if(h2<=1e-12)throw Error('المثلث عديم المساحة أو شديد التسطح.');return[[0,0],[a,0],[x,Math.sqrt(h2)]];
}
export function resolveOpening(p:Project){
 let polygon:V2[],rectangle=false,radius:number|undefined,estimatedDiagonal:number|undefined;
 if(p.cad){polygon=cleanPolygon(p.cad.opening);if(polygon.length<3)throw Error('محيط CAD غير صالح.');}
 else if(p.opening==='circle'){const r=p.circleRadius??p.length/2;if(!Number.isFinite(r)||r<=0)throw Error('أدخل نصف قطر صالحاً.');return{polygon:[] as V2[],sides:[] as number[],angles:[] as number[],length:2*r,width:2*r,area:Math.PI*r*r,rectangle:false,radius:r,estimatedDiagonal:undefined as number|undefined};}
 else if(p.opening==='polygon'){const n=p.polygonCount??8;if(!Number.isInteger(n)||n<5||n>32)throw Error('عدد أضلاع المضلع من 5 إلى 32.');const s=openingSides(p);if(s.length!==n||s.some(v=>!Number.isFinite(v)||v<=0||Math.abs(v-s[0])>1e-7))throw Error('المضلع المنتظم يحتاج جميع أضلاعه متساوية. الفتحة غير المنتظمة تستخدم خيار غير ذلك.');radius=s[0]/(2*Math.sin(Math.PI/n));polygon=Array.from({length:n},(_,i)=>{const a=-Math.PI/2-Math.PI/n+2*Math.PI*i/n;return[radius!*Math.cos(a),radius!*Math.sin(a)] as V2;});}
 else{
  const s=openingSides(p),count=p.opening==='triangle'?3:4;
  if(s.length!==count||s.some(v=>!Number.isFinite(v)||v<.3||v>50))throw Error(`أدخل ${count} قياسات أضلاع كاملة بين 0.30 و50 متر.`);
  if(count===3)polygon=triangle(s[0],s[1],s[2]);
  else{
   const [a,b,c,d]=s;
   const q=p.openingSurvey==='regular'?undefined:p.openingDiagonal;
   // A non-rectangular quadrilateral needs its measured diagonal: four
   // edge lengths alone cannot determine the angles or fabrication geometry.
   if(q===undefined&&(p.openingSurvey==='measured'||needsDiagonal(p)))throw Error('أدخل القطر AC المقاس من الموقع لإكمال حساب الفتحة ذات الفروقات.');
   if(q===undefined){
    polygon=[[0,0],[a,0],[a,b],[0,b]];rectangle=true;
   }else{
    if(!Number.isFinite(q)||q<=0||q>100)throw Error('أدخل طولاً صالحاً للقطر AC بين 0 و100 متر.');
    const abc=triangle(q,b,a)[2],adc=triangle(q,c,d)[2],B:V2=[abc[0],-abc[1]],theta=Math.atan2(B[1],B[0]),cos=Math.cos(theta),sin=Math.sin(theta);
    polygon=([[0,0],B,[q,0],adc] as V2[]).map(([x,y])=>[x*cos+y*sin,-x*sin+y*cos] as V2);
    if(!isConvex(polygon)||cleanPolygon(polygon).length!==4)throw Error('الأضلاع والقطر تنتج فتحة رباعية غير محدبة أو متقاطعة. راجع القياسات.');
    rectangle=polygonAngles(polygon).every(a=>Math.abs(a-90)<1e-6);

   }
  }
 }
 const x0=Math.min(...polygon.map(v=>v[0])),y0=Math.min(...polygon.map(v=>v[1]));polygon=polygon.map(([x,y])=>[x-x0,y-y0]);
 const length=Math.max(...polygon.map(v=>v[0])),width=Math.max(...polygon.map(v=>v[1]));
 if(!p.cad&&Math.max(length,width)>50+1e-7)throw Error('الامتداد الكلي للفتحة يتجاوز 50 متر. راجع الأضلاع والقطر.');
 if(!Number.isFinite(length+width)||Math.min(length,width)<.000001||area(polygon)<1e-8)throw Error('أبعاد الفتحة تنتج مساحة غير صالحة.');
 return{polygon,sides:polygon.map((a,i)=>{const b=polygon[(i+1)%polygon.length];return Math.hypot(b[0]-a[0],b[1]-a[1]);}),angles:polygonAngles(polygon),length,width,area:area(polygon),rectangle,radius,estimatedDiagonal};
}
export function withOpeningSides(p:Project,sides:number[],diagonal=p.openingDiagonal):Project{
 const next={...p,openingSides:sides,openingDiagonal:diagonal};try{const g=resolveOpening(next);return{...next,length:g.length,width:g.width,...(p.opening==='polygon'?{polygonRadius:g.radius}:{})};}catch{return next;}
}
export function openingInPlan(p:Project,polygon:V2[],length:number):V2[]{return p.fall==='width'?polygon:polygon.map(([x,y])=>[y,length-x]);}
