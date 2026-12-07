import type {Company,Member,Pane,Side,V2,V3} from './skylight';
import {area,cleanPolygon,clipPlane,insetPolygon,allowance,triangulate,distance} from './geometry';
import {arcSegments} from './curves';
export type VerticalCylinder={radius:number;centerX:number;centerY:number;theta0:number;theta1:number;sampling:number};
export const verticalPoint=(c:VerticalCylinder,[u,z]:V2):V3=>[c.centerX+c.radius*Math.cos(c.theta0+u/c.radius),c.centerY+c.radius*Math.sin(c.theta0+u/c.radius),z];
export function verticalPaneTriangles(p:Pane):V3[][]{
 const c=p.verticalCurve!,lo=Math.min(...p.cut.map(p=>p[0])),hi=Math.max(...p.cut.map(p=>p[0])),n=arcSegments(c.radius,(hi-lo)/c.radius,c.sampling),out:V3[][]=[];
 for(let i=0;i<n;i++){const a=lo+(hi-lo)*i/n,b=lo+(hi-lo)*(i+1)/n,q=clipPlane(clipPlane(p.cut,1,0,a),-1,0,-b);if(q.length>=3)out.push(...triangulate(q).map(t=>t.map(p=>verticalPoint(c,p))));}return out;
}
export function circularGlassBase(c:VerticalCylinder,bottom:number,top:(theta:number)=>number,company:Company,selected:Side[]=['left','right','low','high']):{members:Member[];panes:Pane[]}{
 const members:Member[]=[],panes:Pane[]=[],cap=(company.limit+company.face-company.bite)/100,face=company.face/100,span=2*Math.PI*c.radius,n=Math.max(8,Math.ceil(span/(cap*.9)/4)*4),sweep=2*Math.PI/n;
 const sides=(theta:number):Side=>Math.abs(Math.cos(theta))>Math.abs(Math.sin(theta))?Math.cos(theta)<0?'left':'right':Math.sin(theta)<0?'low':'high';
 const columns=Array.from({length:n+1},(_,i)=>i*sweep),maximum=Math.max(...columns.map(top)),rows=Math.max(1,Math.ceil((maximum-bottom)/(cap*.9))),dh=(maximum-bottom)/rows;
 const active=(i:number)=>selected.includes(sides((columns[i%n]+columns[i%n+1])/2));
 if(Array.from({length:n},(_,i)=>active(i)).filter(Boolean).length*rows>2600)throw Error('القاعدة الدائرية تتجاوز 2600 خلية؛ راجع حد الزجاج والأبعاد والارتفاع.');
 const add=(kind:Member['kind'],path:V3[],group:Side,role:string,curve?:VerticalCylinder,length?:number)=>{if(path.length<2||distance(path[0],path.at(-1)!)<1e-8)return;members.push({id:'',kind,group,a:path[0],b:path.at(-1)!,path:path.length>2?path:undefined,length:length??path.slice(1).reduce((s,p,i)=>s+distance(path[i],p),0),role,curved:!!curve,verticalCurve:curve,normal:[(path[0][0]-c.centerX)/c.radius,(path[0][1]-c.centerY)/c.radius,0]});};
 for(let i=0;i<n;i++){
  if(!active(i))continue;
  const a=columns[i],b=columns[i+1],side=sides((a+b)/2),curve={...c,theta0:a,theta1:b},width=c.radius*sweep;
  const count=Math.max(4,arcSegments(Math.max(c.radius,(maximum-bottom)/2),sweep,c.sampling)),us=Array.from({length:count+1},(_,j)=>width*j/count),outline=cleanPolygon([[0,bottom],[width,bottom],...us.toReversed().map(u=>[u,top(a+u/c.radius)] as V2)]);
  // M stays vertical and continuous; T arcs finish between the M faces.
  const start=verticalPoint(curve,[0,bottom]),end=verticalPoint(curve,[0,top(a)]);add('m',[start,end],side,'قائم M للقاعدة الدائرية؛ برشر وتشطيب حسب القطعة');
  if(!active((i+1)%n))add('m',[verticalPoint(curve,[width,bottom]),verticalPoint(curve,[width,top(b)])],side,'قائم نهاية الجهة المختارة للقاعدة الدائرية؛ برشر وتشطيب حسب القطعة');
  const angularInset=face/(2*c.radius),t0=a+angularInset,t1=b-angularInset;
  const ring=(z:(t:number)=>number,role:string)=>{if(t1<=t0)return;const segments=Math.max(4,arcSegments(c.radius,t1-t0,c.sampling)),path=Array.from({length:segments+1},(_,j)=>{const t=t0+(t1-t0)*j/segments;return[c.centerX+c.radius*Math.cos(t),c.centerY+c.radius*Math.sin(t),z(t)] as V3;});
   const flat=path.every(p=>Math.abs(p[2]-path[0][2])<1e-8),steps=64,h=(t1-t0)/steps,speed=(t:number)=>Math.hypot(c.radius,(z(t+1e-5)-z(t-1e-5))/2e-5);let trueLength=0;for(let j=0;j<=steps;j++)trueLength+=(j===0||j===steps?1:j%2?4:2)*speed(t0+j*h);trueLength*=h/3;add('t',path,side,role,{...curve,theta0:t0,theta1:t1},flat?c.radius*(t1-t0):trueLength);
  };
  ring(()=>bottom,'T قوس سفلي صافٍ بين M؛ سليكون فقط');ring(top,'T رأس القاعدة يتبع حافة السقف؛ سليكون فقط');
  for(let r=1;r<rows;r++){
   const z=bottom+r*dh;if(z>=Math.max(top(a),top(b))-1e-8)continue;
   // Columns end on quadrant boundaries, so a sloped roof height is monotone here.
   let lo=t0,hi=t1;if(top(lo)<z){let x=lo,y=hi;for(let k=0;k<40;k++){const mid=(x+y)/2;if(top(mid)<z)x=mid;else y=mid;}lo=y;}if(top(hi)<z){let x=lo,y=hi;for(let k=0;k<40;k++){const mid=(x+y)/2;if(top(mid)>=z)x=mid;else y=mid;}hi=x;}if(hi-lo>1e-8){const samples=arcSegments(c.radius,hi-lo,c.sampling),path=Array.from({length:samples+1},(_,j)=>{const t=lo+(hi-lo)*j/samples;return[c.centerX+c.radius*Math.cos(t),c.centerY+c.radius*Math.sin(t),z] as V3;});add('t',path,side,'T حلقة تقسيم للقاعدة الدائرية؛ سليكون فقط',{...curve,theta0:lo,theta1:hi},c.radius*(hi-lo));}
  }
  for(let r=0;r<rows;r++){
   const frame=clipPlane(clipPlane(outline,0,1,bottom+r*dh),0,-1,-bottom-(r+1)*dh);if(frame.length<3||area(frame)<1e-9)continue;
   const clear=insetPolygon(frame,face/2);if(clear.length<3||area(clear)<1e-9)continue;const cut=allowance(clear,company.bite/100),w=Math.max(...cut.map(p=>p[0]))-Math.min(...cut.map(p=>p[0])),h=Math.max(...cut.map(p=>p[1]))-Math.min(...cut.map(p=>p[1]));
   if(w<=0||h<=0||w>company.limit/100+1e-7||h>company.limit/100+1e-7)throw Error('تعذر تحقيق مقاس قص القاعدة الدائرية. راجع ارتفاعها وحد الزجاج.');
   const perimeter=cut.reduce((s,p,j)=>s+Math.hypot(p[0]-cut[(j+1)%cut.length][0],p[1]-cut[(j+1)%cut.length][1]),0);
   panes.push({id:'',group:side,cut,polygon:cut.map(p=>verticalPoint(curve,p)),framePolygon:frame.map(p=>verticalPoint(curve,p)),width:w,height:h,area:area(cut),perimeter,limit:company.limit/100,source:'generated',verticalCurve:curve,shape:'زجاج أسطواني رأسي للقاعدة الدائرية',note:`فرد على أسطوانة رأسية R=${c.radius}م؛ تصنيع منحني، زيادة القص مرة واحدة. سماحية المنحنى ${c.sampling} ملم.`});
  }
 }
 if(selected.length&&!panes.length)throw Error('القاعدة الدائرية لا تستوعب زجاجاً صافياً مع عرض البروفيل الحالي.');
 return{members,panes};
}
