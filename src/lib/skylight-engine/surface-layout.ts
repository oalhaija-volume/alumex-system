import {verticalPaneTriangles} from './circular-glass-base';
import type {Project,V2,V3,Pane,Member,Company} from './skylight';
import type {RoofCell,Options} from './roof-layout';
import {area,centroid,cleanPolygon,clipConvex,localPlane,triangulate,insetPolygon,allowance,fabricationPlane} from './geometry';
import {arcSegments,curveTolerance} from './curves';
export type SystemMetrics={radiusM?:number;sweepDegrees?:number;ridgeLengthM?:number;rings?:number;sectors?:number;meridianChordM?:number;turnDegrees?:number;jointInternalDegrees?:number;jointBisectorDegrees?:number;sawDeviationDegrees?:number;construction?:string};
export type Cylinder={radius:number;centerY:number;centerZ:number;theta0:number;theta1:number;x0:number;x1:number;sampling:number};
export const curvePoint=(c:Cylinder,x:number,t:number):V3=>[x,c.centerY+c.radius*Math.sin(t),c.centerZ+c.radius*Math.cos(t)];
function axis(span:number,capacity:number){const n=Math.max(1,Math.ceil(span/capacity));return Array.from({length:n+1},(_,i)=>span*i/n);}
function heightOfFaces(faces:V3[][]){return (x:number,y:number)=>{
  for(const face of faces){const boundary=cleanPolygon(face.map(p=>[p[0],p[1]])),inside=boundary.every((a,i)=>{const b=boundary[(i+1)%boundary.length];return(b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0])>=-1e-7;});if(!inside)continue;const {normal:n}=localPlane(face),o=face[0];return o[2]-(n[0]*(x-o[0])+n[1]*(y-o[1]))/n[2];}
  throw Error('تعذر تحديد ارتفاع نقطة على سطح السكايلايت.');
 };}
export function extendedRoofLayout(o:Options,project:Project){
 const {W,D,low,high,boundary,mode,cuts,shape,limit,gap,face}=o,drop=high-low,capacity=(cuts==='mixed'?Math.min(.7,limit):limit)+gap,cells:RoofCell[]=[],warnings:string[]=[],faces:V3[][]=[],systemMetrics:SystemMetrics={construction:project.vaultGlazing==='curved'?'curved':'faceted'};
 if(drop<=1e-8)throw Error('هذا النظام يحتاج قمة أعلى من الحافة.');
 const rectangular=boundary.length===4&&boundary.every(p=>(Math.abs(p[0])<1e-6||Math.abs(p[0]-W)<1e-6)&&(Math.abs(p[1])<1e-6||Math.abs(p[1]-D)<1e-6));
 if(!rectangular&&['barrel','quartervault'].includes(mode)&&project.vaultGlazing==='curved')throw Error('الزجاج الأسطواني المنحني مع فتحة غير منتظمة يحتاج نموذج CAD وتفصيل المورد؛ اختاري القبو المضلّع لهذه الفتحة.');
 if(mode!=='radial'&&!rectangular&&boundary.length!==4)throw Error('هذا النظام يحتاج فتحة رباعية محدبة.');
 let xs=axis(W,capacity*.93),ys:number[][]=[],height:(x:number,y:number)=>number,ownMembers:Member[]|undefined;
 const put=(poly:V3[],name:string,curve?:Cylinder)=>{if(cells.length>=2600)throw Error('عدد الألواح يتجاوز 2600؛ راجع الأبعاد والتقسيم.');cells.push({polygon:poly,shape:name,limit:cuts==='mixed'?Math.min(limit,.7):limit,curve});};
 const tile=(macro:V3[])=>{
  const plane=localPlane(macro),poly=plane.poly,x0=Math.min(...poly.map(p=>p[0])),x1=Math.max(...poly.map(p=>p[0])),y0=Math.min(...poly.map(p=>p[1])),y1=Math.max(...poly.map(p=>p[1])),nx0=Math.max(1,Math.ceil((x1-x0)/capacity)),ny0=Math.max(1,Math.ceil((y1-y0)/capacity));
  let chosen:V3[][]|undefined;
  const valid=(q:V3[])=>{const p=fabricationPlane(q),clear=insetPolygon(p.poly,face/2);if(clear.length<3||area(clear)<1e-8)return false;const cut=allowance(clear,face-gap),w=Math.max(...cut.map(p=>p[0]))-Math.min(...cut.map(p=>p[0])),h=Math.max(...cut.map(p=>p[1]))-Math.min(...cut.map(p=>p[1]));return Math.min(w,h)>0&&Math.max(w,h)<=(cuts==='mixed'?Math.min(limit,.7):limit)+1e-7;};
  search:for(let extra=0;extra<=12;extra++)for(let dx=0;dx<=Math.min(extra,6);dx++){const dy=extra-dx;if(dy>6)continue;const nx=nx0+dx,ny=ny0+dy,gx=Array.from({length:nx+1},(_,i)=>x0+(x1-x0)*i/nx),gy=Array.from({length:ny+1},(_,i)=>y0+(y1-y0)*i/ny),pieces:V3[][]=[];
   for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){const q=clipConvex([[gx[i],gy[j]],[gx[i+1],gy[j]],[gx[i+1],gy[j+1]],[gx[i],gy[j+1]]],poly);if(q.length<3||area(q)<1e-9)continue;
    if(cuts==='shape'&&shape==='triangle'&&q.length>3){const c=centroid(q);for(let k=0;k<q.length;k++)pieces.push([q[k],q[(k+1)%q.length],c].map(plane.map));}else pieces.push(q.map(plane.map));
   }
   if(pieces.length&&pieces.every(valid)){chosen=pieces;break search;}
  }
  if(!chosen)throw Error('لا يوجد تقطيع مستوٍ صالح لهذا الوجه بعد خصم البروفيلات. راجع شكل التقطيع أو أبعاد خط القمة.');
  for(const p of chosen)put(p,p.length===3?'مثلث على مستوى الوجه':'مستطيل / شبه منحرف');
 };
 if(mode==='gable'){
  height=(_,y)=>low+drop*(1-Math.abs(2*y/D-1));
  for(const half of [[[0,0],[W,0],[W,D/2],[0,D/2]],[[0,D/2],[W,D/2],[W,D],[0,D]]] as V2[][]){
   const footprint=clipConvex(half,boundary);if(footprint.length>=3&&area(footprint)>1e-8)faces.push(footprint.map(([x,y])=>[x,y,height(x,y)] as V3));
  }
  faces.forEach(tile);
  ys=xs.slice(1).map(()=>[0,...axis(D/2,capacity/Math.hypot(1,2*drop/D)).slice(1),...axis(D/2,capacity/Math.hypot(1,2*drop/D)).slice(1).map(y=>D/2+y)]);
  warnings.push('السقف الجملوني بوجهين مستويين؛ قوائم M تنتهي عند تغير الاتجاه في خط القمة، وT يقص بينها.');
 }else if(mode==='hipridge'){
  const ratio=project.ridgeRatio??.5,a=W*(1-ratio)/2,b=W-a;
  let p:V3=[a,D/2,high],q:V3=[b,D/2,high];
  if(rectangular)faces.push([[0,0,low],[W,0,low],q,p],[[W,D,low],[0,D,low],p,q],[[0,D,low],[0,0,low],p],[[W,0,low],[W,D,low],q]);
  else{
   const middle=centroid(boundary),midpoints=boundary.map((v,i)=>[(v[0]+boundary[(i+1)%4][0])/2,(v[1]+boundary[(i+1)%4][1])/2] as V2);
   const left=midpoints.reduce((j,v,i)=>v[0]<midpoints[j][0]?i:j,0),start=(left+1)%4,[A,B,C,D0]=Array.from({length:4},(_,i)=>boundary[(start+i)%4]),lm=midpoints[left],rm=midpoints[(left+2)%4];
   p=[middle[0]*(1-ratio)+lm[0]*ratio,middle[1]*(1-ratio)+lm[1]*ratio,high];
   q=[middle[0]*(1-ratio)+rm[0]*ratio,middle[1]*(1-ratio)+rm[1]*ratio,high];
   const V=(v:V2):V3=>[v[0],v[1],low];
   faces.push([V(A),V(B),q],[V(A),q,p],[V(C),V(D0),p],[V(C),p,q],[V(D0),V(A),p],[V(B),V(C),q]);
   warnings.push('الفتحة غير المنتظمة: أوجه الهيب مقسّمة إلى مثلثات مستوية لضمان تطابق الزجاج مع حدود الفتحة.');
  }
  systemMetrics.ridgeLengthM=Math.hypot(q[0]-p[0],q[1]-p[1]);
  faces.forEach(tile);height=heightOfFaces(faces);ys=xs.slice(1).map(()=>[0,D/2,D]);
  warnings.push(`طول خط القمة ${((b-a)*1000).toFixed(1)} ملم؛ الميل عند نهايتي Hip قد يختلف عن الوجهين الجانبيين، وزوايا الأوجه محسوبة منفصلة.`);
 }else if(mode==='radial'){
  if(project.opening!=='polygon')throw Error('القبة الشعاعية تحتاج فتحة مضلعة منتظمة. اختر المثمن أو مضلع 16 ضلعاً.');
  const center=centroid(boundary),R=Math.hypot(boundary[0][0]-center[0],boundary[0][1]-center[1]);if(drop>R+1e-8)throw Error('ارتفاع القبة الشعاعية لا يتجاوز نصف قطر القاعدة في هذا النموذج دون بروز جانبي.');
  const sphere=(R*R+drop*drop)/(2*drop),angle=2*Math.atan(drop/R),rings=Math.max(project.radialRings??4,Math.ceil(sphere*angle/(capacity*.83)));if(rings>24||rings*boundary.length>2600)throw Error('عدد حلقات القبة كبير؛ راجع ارتفاعها أو قطرها.');
  const sectors=boundary.flatMap((a,i)=>{const b=boundary[(i+1)%boundary.length],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/(capacity*.87)));return Array.from({length:n},(_,j)=>[a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n] as V2);});
  const row=(i:number)=>{const theta=angle*i/rings,r=sphere*Math.sin(theta),z=high-sphere+sphere*Math.cos(theta);return sectors.map(([x,y])=>[center[0]+(x-center[0])*r/R,center[1]+(y-center[1])*r/R,z] as V3);};
  for(let k=0;k<rings;k++){const inner=row(k),outer=row(k+1);for(let i=0;i<sectors.length;i++){const j=(i+1)%sectors.length,poly=k===0?[[center[0],center[1],high] as V3,outer[i],outer[j]]:[inner[i],outer[i],outer[j],inner[j]];faces.push(poly);if(k>0&&cuts==='shape'&&shape==='triangle'){const c=poly.reduce((s,p)=>s.map((v,i)=>v+p[i]/poly.length) as V3,[0,0,0] as V3);for(let k=0;k<poly.length;k++)put([poly[k],poly[(k+1)%poly.length],c],'مثلث شعاعي');}else put(poly,k===0?'مثلث قمة شعاعي':'شبه منحرف شعاعي');}}
  Object.assign(systemMetrics,{radiusM:sphere,sweepDegrees:angle*180/Math.PI,rings,sectors:sectors.length,meridianChordM:2*sphere*Math.sin(angle/(2*rings)),turnDegrees:angle/rings*180/Math.PI,jointInternalDegrees:180-angle/rings*180/Math.PI,jointBisectorDegrees:(180-angle/rings*180/Math.PI)/2,sawDeviationDegrees:angle/rings*90/Math.PI});
  height=heightOfFaces(faces);xs=[0,W];ys=[[0,D]];warnings.push(`قبة شعاعية: ${boundary.length} قطاعاً × ${rings} حلقات. كل وجه مسطح؛ زوايا الانعطاف من هندسة النموذج، وليست ثوابت من الصورة.`);
 }else{
  const half=mode==='barrel',span=half?D/2:D;if(drop>span+1e-8)throw Error(half?'ارتفاع القبو لا يتجاوز نصف عرضه في القوس الدائري دون بروز.':'ارتفاع القبو الجانبي لا يتجاوز عرضه في القوس الدائري حتى ربع دائرة.');
  const radius=(span*span+drop*drop)/(2*drop),angle=2*Math.atan(drop/span),theta0=-angle,theta1=half?angle:0,centerY=half?D/2:D,centerZ=high-radius,arc=radius*(theta1-theta0),minimum=project.vaultSegments??8,n=Math.max(minimum,Math.ceil(arc/(capacity*.9))),count=half?n+(n%2):n,angles=Array.from({length:count+1},(_,i)=>theta0+(theta1-theta0)*i/count),curve=project.vaultGlazing==='curved';
  Object.assign(systemMetrics,{radiusM:radius,sweepDegrees:(theta1-theta0)*180/Math.PI,sectors:count,turnDegrees:(theta1-theta0)/count*180/Math.PI});
  const c:Cylinder={radius,centerY,centerZ,theta0,theta1,x0:0,x1:W,sampling:curveTolerance(project.curveToleranceMm)},points=angles.map(t=>curvePoint(c,0,t));ys=xs.slice(1).map(()=>points.map(p=>p[1]));
  height=(_,y)=>{if(curve)return centerZ+Math.sqrt(Math.max(0,radius*radius-(y-centerY)**2));const i=Math.max(0,Math.min(points.length-2,points.findIndex((p,j)=>j>0&&p[1]>=y-1e-9)-1)),a=points[i],b=points[i+1];return a[2]+(b[2]-a[2])*(y-a[1])/(b[1]-a[1]);};
  for(let i=0;i<xs.length-1;i++)for(let j=0;j<count;j++){
   const panel={...c,x0:xs[i],x1:xs[i+1],theta0:angles[j],theta1:angles[j+1]},poly=[curvePoint(c,xs[i],angles[j]),curvePoint(c,xs[i+1],angles[j]),curvePoint(c,xs[i+1],angles[j+1]),curvePoint(c,xs[i],angles[j+1])];
   if(curve)put(poly,'زجاج أسطواني منحني',panel);
   else{
    const footprint=rectangular?poly.map(p=>[p[0],p[1]] as V2):clipConvex(poly.map(p=>[p[0],p[1]] as V2),boundary);
    if(footprint.length<3||area(footprint)<1e-9)continue;
    const face=footprint.map(([x,y])=>[x,y,points[j][2]+(points[j+1][2]-points[j][2])*(y-points[j][1])/(points[j+1][1]-points[j][1])] as V3);
    if(cuts==='shape'&&shape==='triangle'){const center=face.reduce((s,p)=>s.map((v,i)=>v+p[i]/face.length) as V3,[0,0,0] as V3);for(let k=0;k<face.length;k++)put([face[k],face[(k+1)%face.length],center],'مثلث على وجه قبو');}else put(face,'وجه قبو مسطح');
   }
  }
  if(curve){
   ownMembers=[];const samples=arcSegments(radius,theta1-theta0,curveTolerance(project.curveToleranceMm));
   for(const [i,x]of xs.entries()){const path=Array.from({length:samples+1},(_,j)=>curvePoint(c,x,theta0+(theta1-theta0)*j/samples));ownMembers.push({id:`M${String(i+1).padStart(3,'0')}`,kind:'m',group:'roof',a:path[0],b:path.at(-1)!,path,curved:true,curve:{...c,x0:x,x1:x},length:arc,role:'M منحني مستمر؛ الطول على القوس لا الوتر'});}
   let serial=0;for(const t of angles)for(let i=0;i<xs.length-1;i++){const a=curvePoint(c,xs[i]+face/2,t),b=curvePoint(c,xs[i+1]-face/2,t);if(b[0]-a[0]<=0)throw Error('التقطيع لا يستوعب عرض M.');ownMembers.push({id:`T${String(++serial).padStart(3,'0')}`,kind:'t',group:'roof',a,b,joints:[curvePoint(c,xs[i],t),curvePoint(c,xs[i+1],t)],normal:[0,Math.sin(t),Math.cos(t)],length:b[0]-a[0],role:'T بين وجوه M المنحنية؛ سليكون فقط'});}
  }
  warnings.push(`نصف قطر القطاع ${(radius*1000).toFixed(1)} ملم؛ زاوية القوس ${((theta1-theta0)*180/Math.PI).toFixed(3)}°. ${curve?'الزجاج منحني فعلياً؛ أطوال ومساحات الفرد على القوس. ملفات الفرد مخصصة للمورد ولا تعني زجاجاً مسطحاً.':'التنفيذ مضلع بألواح مسطحة؛ أطوال M قطع مستقيمة بين تغيرات الوجه.'}`);
 }
 const covered=cells.reduce((s,c)=>s+area(c.polygon.map(p=>[p[0],p[1]])),0);if(Math.abs(covered-area(boundary))>Math.max(1e-6,area(boundary)*1e-6))throw Error('تغطية نظام السكايلايت غير مكتملة.');
 return{cells,height,xs,ys,warnings,ownMembers,systemMetrics};
}
export function curvedPane(id:string,c:RoofCell,company:Company):Pane{
 const frame=c.curve!,inset=(company.face-company.bite)/200,curve={...frame,x0:frame.x0+inset,x1:frame.x1-inset,theta0:frame.theta0+inset/frame.radius,theta1:frame.theta1-inset/frame.radius},width=curve.x1-curve.x0,height=curve.radius*(curve.theta1-curve.theta0);
 if(width<=0||height<=0)throw Error('لوح منحني لا يستوعب البروفيل ودخول الزجاج. قلّل تقسيمات القبو.');
 const count=arcSegments(curve.radius,curve.theta1-curve.theta0,curve.sampling),angles=Array.from({length:count+1},(_,i)=>curve.theta0+(curve.theta1-curve.theta0)*i/count),polygon=[...angles.map(t=>curvePoint(curve,curve.x0,t)),...angles.toReversed().map(t=>curvePoint(curve,curve.x1,t))];
 return{id,group:'roof',polygon,cut:[[0,0],[width,0],[width,height],[0,height]],width,height,area:width*height,perimeter:2*(width+height),limit:c.limit,shape:c.shape,framePolygon:c.polygon,source:'generated',curve,note:'أبعاد فرد على السطح الأسطواني؛ تصنيع زجاج منحني حسب نصف القطر. زيادة القص مدخلة مرة واحدة.'};
}
export function paneTriangles(p:Pane):V3[][]{
 if(p.verticalCurve)return verticalPaneTriangles(p);
 if(!p.curve){const plane=localPlane(p.polygon);return triangulate(plane.poly).map(t=>t.map(plane.map));}
 const c=p.curve,n=arcSegments(c.radius,c.theta1-c.theta0,c.sampling),out:V3[][]=[];for(let i=0;i<n;i++){const a=c.theta0+(c.theta1-c.theta0)*i/n,b=c.theta0+(c.theta1-c.theta0)*(i+1)/n,A=curvePoint(c,c.x0,a),B=curvePoint(c,c.x1,a),C=curvePoint(c,c.x1,b),D=curvePoint(c,c.x0,b);out.push([A,B,C],[A,C,D]);}return out;
}
