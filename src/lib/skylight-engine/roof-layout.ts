import {extendedRoofLayout,type Cylinder} from './surface-layout';
import type {Project,V2,V3,HeightMode,Opening,CutMode,PaneShape} from './skylight';
import {area,centroid,cleanPolygon,clipConvex,clipPlane,isConvex,pointInPolygon,triangulate,fabricationPlane,insetPolygon,allowance} from './geometry';

export type RoofCell={polygon:V3[];limit:number;shape:string;curve?:Cylinder};
export type Options={W:number;D:number;low:number;high:number;boundary:V2[];opening:Opening;mode:HeightMode;cuts:CutMode;shape:PaneShape;limit:number;limitLong?:number;gap:number;face:number};
export const automaticShapes=['rectangle','square','triangle','hexagon','pentagon','heptagon','octagon'] as const;
export function shapeIssue(shape:PaneShape,cuts:CutMode,mode:HeightMode):string{
 if(cuts!=='shape')return '';
 if(['gable','hipridge','barrel','quartervault','radial'].includes(mode)){if(!['triangle','rectangle'].includes(shape))return 'هذا النظام يدعم التقطيع المتناظر أو المثلثات والمستطيلات حسب مستوى الوجه.';if(mode==='radial'&&shape!=='triangle')return 'القبة الشعاعية تتكون من مثلثات قمة وأشباه منحرفات.';return '';}
 if(mode!=='slope'&&['pentagon','heptagon','octagon'].includes(shape))return 'نمط هذا المضلع مع قطع الإكمال متاح حالياً لسلوب الميل. اختر مثلثاً للهرم أو مثلثاً/سداسياً للقبة.';
 if(shape==='circle'&&mode!=='slope')return 'اللوح الدائري الكامل متاح لسقف أفقي ضمن سلوب الميل؛ الهرم والقبة يحتاجان تقطيعاً مضلعاً.';
 if(shape==='oval')return 'الألواح البيضوية لا تغطي فتحة كاملة دون فراغات. اختر تقطيعاً مضلعاً؛ لا يلزم رفع AutoCAD لهذا الخيار.';
 if(mode!=='slope'&&(shape==='square'||shape==='rectangle'))return 'الأوجه الحالية للهرم والقبة لا تتوافق مع شبكة مربعات أو مستطيلات مسطحة. اختر التقطيع المتناظر أو المثلث؛ لا يلزم رفع AutoCAD.';
 if(mode==='pyramid'&&shape==='hexagon')return 'الأوجه المثلثة لهذا الهرم تحتاج تقطيعاً ضمن مستوى كل وجه. اختر المثلث أو التقطيع المتناظر؛ لا يلزم رفع AutoCAD.';
 return '';
}
export function configurationIssue(p:{paneShape?:PaneShape;cutMode?:CutMode;heightMode?:HeightMode;opening?:Opening;low:number;high:number;vaultGlazing?:string}){
 if(['gable','hipridge','barrel','quartervault'].includes(p.heightMode??'')&&!['rectangle','square'].includes(p.opening??'rectangle'))return 'هذا النظام يحتاج فتحة مستطيلة أو مربعة. اختر هرماً أو قبة للفتحات الأخرى.';
 if(p.heightMode==='radial'&&p.opening!=='polygon')return 'القبة الشعاعية تحتاج فتحة مضلعة منتظمة.';
 if(['barrel','quartervault'].includes(p.heightMode??'')&&p.vaultGlazing==='curved'&&p.cutMode==='shape')return 'الألواح المنحنية الأسطوانية تعتمد شبكة مستطيلات عند الفرد. اختر التقطيع المتناظر أو التنفيذ المضلّع للأشكال الأخرى.';
 const shape=p.paneShape??'rectangle',mode=p.heightMode??'slope',issue=shapeIssue(shape,p.cutMode??'equal',mode);if(issue)return issue;
 if(p.cutMode==='shape'&&['pentagon','heptagon','octagon'].includes(shape)&&!['rectangle','square'].includes(p.opening??'rectangle'))return 'نمط المضلع مع قطع الإكمال يدعم حالياً الفتحة المستطيلة والمربعة على سلوب الميل. اختر مثلثاً أو تقطيعاً متناظراً لهذه الفتحة.';
 if(p.cutMode==='shape'&&shape==='circle'){
  if(p.opening!=='circle')return 'اللوح الدائري يحتاج فتحة دائرية؛ اختر تقطيعاً مضلعاً للفتحة الحالية.';
  if(Math.abs(p.high-p.low)>1e-8)return 'اللوح الدائري يحتاج ارتفاعين متساويين؛ السلوب المائل يعطي قصاً بيضوياً.';
 }
 return '';
}
function cellSize(poly:V3[],face:number,gap:number){
 const plane=fabricationPlane(poly),clear=insetPolygon(plane.poly,face/2),cut=clear.length>=3?allowance(clear,face-gap):[];
 if(cut.length<3)return [0,0];
 return [Math.max(...cut.map(p=>p[0]))-Math.min(...cut.map(p=>p[0])),Math.max(...cut.map(p=>p[1]))-Math.min(...cut.map(p=>p[1]))];
}
function subdivisions(poly:V3[],n:number):V3[][]{
 const [a,b,c]=poly,point=(i:number,j:number):V3=>a.map((v,k)=>v+(b[k]-v)*i/n+(c[k]-v)*j/n) as V3,out:V3[][]=[];
 for(let i=0;i<n;i++)for(let j=0;j<n-i;j++){
  out.push([point(i,j),point(i+1,j),point(i,j+1)]);
  if(i+j<n-1)out.push([point(i+1,j),point(i+1,j+1),point(i,j+1)]);
 }
 return out;
}
function triangleCount(faces:V3[][],limit:number,face:number,gap:number){
 for(let n=1;n*n*faces.length<=2600;n++){
  const sizes=faces.map(p=>cellSize([p[0],p[0].map((v,k)=>v+(p[1][k]-v)/n) as V3,p[0].map((v,k)=>v+(p[2][k]-v)/n) as V3],face,gap));
  if(sizes.every(s=>Math.min(...s)>0&&Math.max(...s)<=limit+1e-7))return n;
 }
 throw Error(`لا توجد تقسيمات مثلثة صالحة لهذه الأبعاد ضمن حد ${(limit*100).toFixed(0)} سم بعد حساب البروفيل ودخول الزجاج. غيّر أبعاد الفتحة أو الارتفاع.`);
}
function fitGrid(W:number,run:number,limit:number,face:number,gap:number,shape:PaneShape,limitLong=limit){
 let best:{nx:number;ny:number}|undefined;
 const maxCells=Math.floor(2600/(shape==='triangle'?2:1)),startX=Math.max(1,Math.ceil(W/(limitLong+3*face))),startY=Math.max(1,Math.ceil(run/(limit+3*face)));
 // Search by the existing model cell cap, without imposing a minimum pane size.
 for(let nx=startX;nx*startY<=Math.min(maxCells,best?best.nx*best.ny-1:maxCells);nx++)for(let ny=startY;nx*ny<=Math.min(maxCells,best?best.nx*best.ny-1:maxCells);ny++){
  const x=W/nx,y=run/ny;
  const poly:V3[]=shape==='triangle'?[[0,0,0],[x,0,0],[x,y,0]]:[[0,0,0],[x,0,0],[x,y,0],[0,y,0]],size=cellSize(poly,face,gap);
  if(Math.min(...size)>0&&size[0]<=limitLong+1e-7&&size[1]<=limit+1e-7)best={nx,ny};
 }
 if(!best)throw Error(`لا يوجد تقسيم صالح ضمن حد ${(limit*100).toFixed(0)} سم لهذه الأبعاد؛ راجع البروفيل أو القياسات.`);
 return best;
}
export function gridAxis(span:number,capacity:number,small?:number){
 let caps:number[]=[],total=0,n=0;
 while(total<span-1e-9){if(++n>250)throw Error('عدد التقسيمات كبير جداً.');caps=Array.from({length:n},(_,i)=>small!==undefined&&Math.min(i,n-1-i)%2?small:capacity);total=caps.reduce((s,c)=>s+c,0);}
 const ratio=span/total,out=[0];for(const c of caps)out.push(out.at(-1)!+c*ratio);out[out.length-1]=span;return out;
}
function centeredSquareAxis(span:number,step:number){
 const n=Math.max(1,Math.ceil(span/step-1e-9));if(n===1)return[0,span];
 const end=(span-(n-2)*step)/2,out=[0,end];for(let i=1;i<=n-2;i++)out.push(end+i*step);out.push(span);return out;
}
function squarePitch(W:number,run:number,capacity:number){
 const nx=Math.max(1,Math.ceil(W/capacity)),ny=Math.max(1,Math.ceil(run/capacity)),candidates=[0,1,2].flatMap(i=>[W/(nx+i),run/(ny+i)]).filter(v=>v<=capacity+1e-8).sort((a,b)=>b-a);
 for(const step of candidates){const xs=centeredSquareAxis(W,step),ys=centeredSquareAxis(run,step);if(xs.slice(1).some((x,i)=>ys.slice(1).some((y,j)=>Math.abs(x-xs[i]-(y-ys[j]))<1e-7)))return step;}
 return Math.min(capacity,W,run);
}
const key=(p:V2)=>p.map(v=>+v.toFixed(8)).join(',');
// Join clipped triangles again when their union is a convex cell; a CAD notch remains split.
function convexUnion(input:V2[][]):V2[][]{
 const polygons=input.map(cleanPolygon);let changed=true;
 while(changed){changed=false;outer:for(let i=0;i<polygons.length;i++)for(let j=i+1;j<polygons.length;j++){
  const a=polygons[i],b=polygons[j];let shared=false;const edges=new Map<string,[V2,V2]>();
  for(const q of [a,b])for(let k=0;k<q.length;k++){const v=q[k],w=q[(k+1)%q.length],forward=key(v)+'|'+key(w),reverse=key(w)+'|'+key(v);if(edges.has(reverse)){edges.delete(reverse);shared=true;}else edges.set(forward,[v,w]);}
  if(!shared)continue;const rest=[...edges.values()],out:V2[]=[];let next=rest.shift();if(!next)continue;
  const first=key(next[0]);out.push(next[0]);let end=next[1];while(rest.length&&key(end)!==first){out.push(end);const at=rest.findIndex(e=>key(e[0])===key(end));if(at<0)break;next=rest.splice(at,1)[0];end=next[1];}
  if(rest.length||key(end)!==first||out.length<3||!isConvex(out))continue;
  polygons[i]=cleanPolygon(out);polygons.splice(j,1);changed=true;break outer;
 }}return polygons;
}
export function roofLayout(o:Options,project:Project):{cells:RoofCell[];height:(x:number,y:number)=>number;xs:number[];ys:number[][];warnings:string[];ownMembers?:import('./skylight').Member[];systemMetrics?:import('./surface-layout').SystemMetrics}{
 if(['gable','hipridge','barrel','quartervault','radial'].includes(o.mode))return extendedRoofLayout(o,project);
 const {W,D,low,high,boundary,opening,mode,cuts,shape,limit,gap,face}=o,rectLong=mode==='slope'&&cuts==='equal'&&shape==='rectangle'?(o.limitLong??limit):limit,drop=high-low,mixed=cuts==='mixed',capacity=limit+gap,cells:RoofCell[]=[],warnings:string[]=[];
 const issue=shapeIssue(shape,cuts,mode);if(issue)throw Error(issue);
 if(mode!=='slope'&&drop<=1e-8)throw Error('ارتفاع القمة يجب أن يكون أكبر من ارتفاع الحافة.');
 if(mode!=='slope'&&!isConvex(boundary))throw Error('الهرم والقبة التلقائيان يحتاجان فتحة محدبة؛ ارفع نموذج DXF مكتمل للفتحة المقعرة.');
 const slope=Math.hypot(1,drop/D),xs=gridAxis(W,capacity,mixed?Math.min(limit,.7)+gap:undefined),ys=xs.slice(1).map((_,i)=>gridAxis(D,((mixed&&Math.min(i,xs.length-2-i)%2?Math.min(limit,.7):limit)+gap)/slope));
 const center=isConvex(boundary)?centroid(boundary):[W/2,D/2];
 let height=(x:number,y:number)=>low+drop*y/D;
 const put=(poly:V3[],max:number,name:string)=>{if(poly.length<3)return;if(cells.length>=2600)throw Error('هذا التصميم ينتج أكثر من 2600 لوح؛ صغّر الفتحة.');cells.push({polygon:poly,limit:max,shape:name});};
 const putShape=(poly:V3[],max:number,name:string)=>{
  if(cuts==='shape'&&shape==='triangle'){
   // Each triangle is a real cell. No second frame is laid over the triangle.
   const origin=poly[0],u=poly[1].map((v,i)=>v-origin[i]) as V3;
   let n:V3=[0,0,0];for(let j=2;j<poly.length;j++){const v=poly[j].map((v,i)=>v-origin[i]) as V3;n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];if(Math.hypot(...n)>1e-8)break;}
   const nl=Math.hypot(...n),ul=Math.hypot(...u);if(nl<1e-8||ul<1e-8)return;n=n.map(v=>v/nl) as V3;const e=u.map(v=>v/ul) as V3,f:V3=[n[1]*e[2]-n[2]*e[1],n[2]*e[0]-n[0]*e[2],n[0]*e[1]-n[1]*e[0]];
   const flat=poly.map(p=>[p.reduce((s,v,i)=>s+(v-origin[i])*e[i],0),p.reduce((s,v,i)=>s+(v-origin[i])*f[i],0)] as V2);
   for(const t of triangulate(flat))put(t.map(([x,y])=>origin.map((v,i)=>v+x*e[i]+y*f[i]) as V3),max,'مثلث');
  }else put(poly,max,name);
 };
 if(mode==='slope'){
  const map=([x,y]:V2):V3=>[x,y,height(x,y)],contours=isConvex(boundary)?[boundary]:triangulate(boundary);
  if(boundary.length===3&&!mixed&&(cuts==='equal'||shape==='triangle')){
   const facePoly=boundary.map(map),n=triangleCount([facePoly],limit,face,gap);
   for(const p of subdivisions(facePoly,n))put(p,limit,'مثلث');
  }else if(cuts==='shape'&&shape==='circle'){
   if(Math.abs(drop)>1e-8)throw Error('قص الزجاج الدائري على فتحة دائرية يحتاج سقفاً أفقياً؛ الميل يحوّل المقاس الفعلي إلى بيضوي. اجعل الارتفاعين متساويين أو اختر تقطيعاً مناسباً.');
   if(opening!=='circle')throw Error('الألواح الدائرية لا تغطي فتحة مضلعة دون فراغات. اختر تقطيعاً مضلعاً متناظراً.');
   put(boundary.map(map),limit,'دائرة · لوح واحد');
  }else if(opening==='circle'&&cuts==='equal'&&Math.max(W,D*slope)<=2*(limit+gap)){
   // Four reflected quarters are congruent on the sloping ellipse as well as in plan.
   for(let i=0;i<2;i++)for(let j=0;j<2;j++){
    const q=clipConvex(boundary,[[i*W/2,j*D/2],[(i+1)*W/2,j*D/2],[(i+1)*W/2,(j+1)*D/2],[i*W/2,(j+1)*D/2]]);
    if(q.length>=3)put(q.map(map),limit,'ربع دائري متناظر');
   }
  }else if(cuts==='shape'&&['pentagon','heptagon','octagon'].includes(shape)){
   const n=shape==='pentagon'?5:shape==='heptagon'?7:8,name=shape==='pentagon'?'خماسي منتظم':shape==='heptagon'?'سباعي منتظم':'ثماني منتظم';
   const origin=centroid(boundary),vertical=boundary.every(p=>boundary.some(q=>Math.hypot(q[0]-(2*origin[0]-p[0]),q[1]-p[1])<1e-6)),swap=!vertical;
   const fw=swap?D*slope:W,fh=swap?W:D*slope,pitch=capacity/Math.SQRT2*.97,gx=gridAxis(fw,pitch),gy=gridAxis(fh,pitch);
   const toPlan=([x,y]:V2):V2=>swap?[y,x/slope]:[x,y/slope];
   xs.splice(0,xs.length,...(swap?gy:gx));ys.splice(0,ys.length,...xs.slice(1).map(()=>swap?gx.map(y=>y/slope):gy.map(y=>y/slope)));
   for(let i=0;i<gx.length-1;i++)for(let j=0;j<gy.length-1;j++){
    const x0=gx[i],x1=gx[i+1],y0=gy[j],y1=gy[j+1],cx=(x0+x1)/2,cy=(y0+y1)/2,r=.27*Math.min(x1-x0,y1-y0),flip=j%2?-1:1,box:V2[]=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]],polygon=cleanPolygon(Array.from({length:n},(_,k)=>{const a=-Math.PI/2+2*Math.PI*k/n;return[cx+r*Math.cos(a),cy+flip*r*Math.sin(a)] as V2;}));
    const pieces:{poly:V2[];name:string}[]=[{poly:polygon,name}];
    for(let k=0;k<n;k++){
     const a=polygon[k],b=polygon[(k+1)%n],u:V2=[a[0]-cx,a[1]-cy],v:V2=[b[0]-cx,b[1]-cy],edge:V2=[b[0]-a[0],b[1]-a[1]];
     let q=clipPlane(box,-u[1],u[0],-u[1]*cx+u[0]*cy);
     q=clipPlane(q,v[1],-v[0],v[1]*cx-v[0]*cy);
     q=clipPlane(q,edge[1],-edge[0],edge[1]*a[0]-edge[0]*a[1]);
     if(q.length>=3&&area(q)>1e-8)pieces.push({poly:q,name:`${q.length} أضلاع · إكمال ${name}`});
    }
    for(const piece of pieces)for(const q of convexUnion(contours.map(b=>clipConvex(piece.poly.map(toPlan),b)).filter(q=>q.length>=3&&area(q)>1e-8))){
     const complete=Math.abs(area(q)-area(piece.poly.map(toPlan)))<1e-7;put(q.map(map),limit,complete?piece.name:`${q.length} أضلاع · إكمال محيط`);
    }
   }
   warnings.push(`${name} على سطح الميل الفعلي مع قطع إكمال مضلعة؛ الشبكة متناظرة وتغطي الفتحة كاملة دون افتراض تراصف المضلع وحده.`);
  }else if(cuts==='shape'&&shape==='hexagon'){
   // One honeycomb, clipped only at the perimeter. It replaces the rectangular grid.
   const r=capacity/(2*slope)*.98,dx=Math.sqrt(3)*r,dy=1.5*r,cx=center[0],cy=center[1];
   if((Math.ceil(W/dx)+2)*(Math.ceil(D/dy)+2)>3000)throw Error('عدد الألواح كبير جداً لهذا التقطيع.');
   for(let row=-Math.ceil(D/dy)-1;row<=Math.ceil(D/dy)+1;row++)for(let col=-Math.ceil(W/dx)-1;col<=Math.ceil(W/dx)+1;col++){
    const x=cx+dx*(col+(Math.abs(row)%2)/2),y=cy+dy*row,hex=Array.from({length:6},(_,i)=>{const a=Math.PI/6+i*Math.PI/3;return[x+r*Math.cos(a),y+r*Math.sin(a)] as V2;});
    for(const q of convexUnion(contours.map(b=>clipConvex(hex,b)).filter(q=>q.length>=3&&area(q)>1e-8)))putShape(q.map(map),limit,q.length===6?'سداسي':'قطعة طرفية');
   }
  }else {
   if(!mixed){
    if(shape==='square'){const step=squarePitch(W,D*slope,capacity),gx=centeredSquareAxis(W,step),gy=centeredSquareAxis(D*slope,step).map(v=>v/slope);xs.splice(0,xs.length,...gx);ys.splice(0,ys.length,...xs.slice(1).map(()=>gy));}
    else{const grid=fitGrid(W,D*slope,limit,face,gap,shape,rectLong);xs.splice(0,xs.length,...Array.from({length:grid.nx+1},(_,i)=>i*W/grid.nx));ys.splice(0,ys.length,...xs.slice(1).map(()=>Array.from({length:grid.ny+1},(_,i)=>i*D/grid.ny)));}
   }
   for(let i=0;i<xs.length-1;i++)for(let j=0;j<ys[i].length-1;j++){
   const base:V2[]=[[xs[i],ys[i][j]],[xs[i+1],ys[i][j]],[xs[i+1],ys[i][j+1]],[xs[i],ys[i][j+1]]],max=mixed&&Math.min(i,xs.length-2-i)%2?Math.min(limit,.7):rectLong;
   for(const q of convexUnion(contours.map(b=>clipConvex(base,b)).filter(q=>q.length>=3&&area(q)>1e-8))){
    if(cuts==='shape'&&shape==='triangle'&&q.length===4){
     const atMiddle=Math.abs((xs[i]+xs[i+1])/2-center[0])<1e-7;
     if(atMiddle){const c:V2=[q.reduce((s,p)=>s+p[0],0)/4,q.reduce((s,p)=>s+p[1],0)/4];for(let k=0;k<4;k++)put([map(q[k]),map(q[(k+1)%4]),map(c)],max,'مثلث');}
     else{const left=(xs[i]+xs[i+1])/2<center[0],start=left?0:1;put([map(q[start]),map(q[(start+1)%4]),map(q[(start+2)%4])],max,'مثلث');put([map(q[start]),map(q[(start+2)%4]),map(q[(start+3)%4])],max,'مثلث');}
    }else putShape(q.map(map),max,shape==='square'&&(Math.abs(xs[i+1]-xs[i]-(ys[i][j+1]-ys[i][j])*slope)<1e-7)?'مربع':shape==='square'?'قطعة إكمال محيط':Math.abs(area(q)-area(base))>1e-8?`${q.length} أضلاع · قطعة محيط`:'مستطيل');
   }
  }}
 }else if(mode==='pyramid'){
  const cx=center[0],cy=center[1],planes=boundary.map((a,i)=>{const b=boundary[(i+1)%boundary.length],nx=-(b[1]-a[1]),ny=b[0]-a[0],c=nx*a[0]+ny*a[1],den=nx*cx+ny*cy-c;return{nx,ny,c,den};});
  height=(x,y)=>low+drop*Math.max(0,Math.min(1,...planes.map(p=>(p.nx*x+p.ny*y-p.c)/p.den)));
  if(project.systemId==='pyramid-steel-grid'&&cuts==='equal'){
   // Retain the two horizontal levels from the original 6×6 plan grid,
   // while changing the face dividers to four rays converging at the apex.
   const gx=Array.from({length:7},(_,i)=>W*i/6),gy=Array.from({length:7},(_,i)=>D*i/6);
   xs.splice(0,xs.length,...gx);ys.splice(0,ys.length,...gx.slice(1).map(()=>gy));
   for(let e=0;e<boundary.length;e++){
    const a=boundary[e],b=boundary[(e+1)%boundary.length];
    const point=(u:number,r:number):V3=>[cx+(a[0]+(b[0]-a[0])*u-cx)*r,cy+(a[1]+(b[1]-a[1])*u-cy)*r,high-drop*r];
    for(let i=0;i<4;i++)for(let j=0;j<3;j++){
     const u0=i/4,u1=(i+1)/4,r0=j/3,r1=(j+1)/3;
     const q:V3[]=j===0?[point(u0,0),point(u0,r1),point(u1,r1)]:[point(u0,r0),point(u0,r1),point(u1,r1),point(u1,r0)];
     put(q,limit,j===0?'مثلث عند القمة':'لوح بين تقسيمات شعاعية وأفقية');
    }
   }
   warnings.push('التقطيعات العمودية شعاعية نحو القمة، مع إبقاء مستويي التقطيع الأفقي السابقين؛ ألواح الهرم مستوية لكل وجه.');
   warnings.push('الهيكل الحديدي الأحمر محاور توضيحية فقط؛ المقطع والوصلات والأحمال والتسعير تتطلب اعتماداً مستقلاً.');
  }else if(!mixed&&(cuts==='equal'||shape==='triangle')){
   const faces=boundary.map((a,i)=>[[cx,cy,high],[...a,low],[...boundary[(i+1)%boundary.length],low]] as V3[]),n=triangleCount(faces,limit,face,gap);
   for(const p of faces)for(const q of subdivisions(p,n))put(q,limit,'مثلث');
  }else for(let edge=0;edge<boundary.length;edge++){
   const a=boundary[edge],b=boundary[(edge+1)%boundary.length],len=Math.hypot(b[0]-a[0],b[1]-a[1]),p=planes[edge],distance=p.den/Math.hypot(p.nx,p.ny),run=Math.hypot(distance,drop),max=mixed&&edge%2?Math.min(limit,.7):limit,cap=max+gap;
   const columns=Math.max(1,Math.ceil(len/cap)),rows=Math.max(1,Math.ceil(run/cap));
   const point=(u:number,r:number):V3=>[cx+(a[0]+(b[0]-a[0])*u-cx)*r,cy+(a[1]+(b[1]-a[1])*u-cy)*r,high-drop*r];
   for(let j=0;j<columns;j++)for(let k=0;k<rows;k++){
    const r0=k/rows,r1=(k+1)/rows,u0=j/columns,u1=(j+1)/columns,poly=k===0?[point(u0,0),point(u0,r1),point(u1,r1)]:[point(u0,r0),point(u0,r1),point(u1,r1),point(u1,r0)];
    putShape(poly,max,k===0?'مثلث قمة':'شبه منحرف');
   }
  }
  warnings.push('M يمتد من الحافة إلى القمة دون فصله عند T؛ ألواح كل وجه من الهرم تقع على مستوى واحد.');
 }else{
  // The lower envelope of supporting planes is a continuous, concave polyhedral dome.
  // Each face is genuinely planar. Shared edges come from the same two planes.
  const cx=center[0],cy=center[1],R2=Math.max(...boundary.map(p=>(p[0]-cx)**2+(p[1]-cy)**2)),A=drop/R2;
  const safety=Math.hypot(1,2*drop/Math.max(.15,Math.min(W,D)/2)),hex=cuts==='shape'&&shape==='hexagon',small=mixed?Math.min(limit,.7):limit;
  type Plane={a:number;b:number;c:number;max:number;name:string};const planes:Plane[]=[],seen=new Set<string>();
  const support=(x:number,y:number,max=limit)=>{
   const dx=x-cx,dy=y-cy,a=-2*A*dx,b=-2*A*dy,c=high+A*(dx*dx+dy*dy)-a*cx-b*cy,id=[a,b,c].map(v=>+v.toFixed(10)).join(',');
   if(seen.has(id))return;seen.add(id);planes.push({a,b,c,max,name:hex?'سداسي':'وجه قبة'});
  };
  if(hex){
   const r=(limit+gap)/(2*safety)*.9,dx=Math.sqrt(3)*r,dy=1.5*r;
   if((Math.ceil(W/dx)+2)*(Math.ceil(D/dy)+2)>1500)throw Error('عدد أوجه القبة كبير جداً؛ صغّر الفتحة أو ارفع نموذج DXF معتمداً.');
   for(let row=-Math.ceil(D/dy);row<=Math.ceil(D/dy);row++)for(let col=-Math.ceil(W/dx);col<=Math.ceil(W/dx);col++){
    const x=cx+dx*(col+(Math.abs(row)%2)/2),y=cy+dy*row;
    if(x>=-.01&&x<=W+.01&&y>=-.01&&y<=D+.01&&(pointInPolygon(boundary,[x,y])||Math.hypot(x-cx,y-cy)<1e-8))support(x,y);
   }
  }else{
   const gx=gridAxis(W,(limit+gap)/safety*.88,mixed?(small+gap)/safety*.88:undefined);
   for(let i=0;i<gx.length-1;i++){const isSmall=mixed&&Math.min(i,gx.length-2-i)%2,gy=gridAxis(D,((isSmall?small:limit)+gap)/safety*.88);for(let j=0;j<gy.length-1;j++){const x=(gx[i]+gx[i+1])/2,y=(gy[j]+gy[j+1])/2;if(pointInPolygon(boundary,[x,y]))support(x,y,isSmall?small:limit);}}
  }
  support(cx,cy);
  for(let i=0;i<boundary.length;i++){
   const p=boundary[i],q=boundary[(i+1)%boundary.length],dx=q[0]-p[0],dy=q[1]-p[1],l=Math.hypot(dx,dy),nx=-dy/l,ny=dx/l,base=nx*p[0]+ny*p[1],den=nx*cx+ny*cy-base,s=2*drop/den;
   planes.push({a:s*nx,b:s*ny,c:low-s*base,max:limit,name:'وجه حافة القبة'});
  }
  if(planes.length>1600)throw Error('عدد أوجه القبة كبير جداً؛ صغّر الفتحة.');
  height=(x,y)=>Math.min(...planes.map(p=>p.a*x+p.b*y+p.c));
  for(let i=0;i<planes.length;i++){
   const p=planes[i];let cell=boundary;
   for(let j=0;j<planes.length&&cell.length>=3;j++)if(j!==i){const q=planes[j];cell=clipPlane(cell,q.a-p.a,q.b-p.b,p.c-q.c);}
   if(cell.length>=3&&area(cell)>1e-8)putShape(cell.map(([x,y])=>[x,y,p.a*x+p.b*y+p.c]),p.max,hex?(cell.length===6?'سداسي':`${cell.length} أضلاع · إكمال القبة`):p.name);
  }
  warnings.push('القبة مؤلفة من أوجه زجاج مسطحة متصلة؛ M لا يُفصل عند T، وينتهي عند تغيير اتجاهه أو زاوية وجه القبة.');
 }
 // For a surveyed skew quadrilateral, supporting dome faces can exceed the
 // selected glass limit. Subdivide their actual planar polygons before adding
 // frame members, so the manufactured glass and model share the same edges.
 const surveyedQuad=mode==='dome'&&['square','rectangle'].includes(opening)&&boundary.length===4&&boundary.some(p=>(Math.abs(p[0])>1e-6&&Math.abs(p[0]-W)>1e-6)||(Math.abs(p[1])>1e-6&&Math.abs(p[1]-D)>1e-6));
 if(surveyedQuad){
  const original=cells.splice(0),queue=original.map(cell=>({cell,depth:0}));
  while(queue.length){
   const {cell,depth}=queue.pop()!,size=cellSize(cell.polygon,face,gap);
   if(Math.min(...size)>0&&Math.max(...size)<=cell.limit+1e-7){cells.push(cell);continue;}
   if(Math.min(...size)<=0||depth>=12)throw Error('أحد أوجه القبة لا يستوعب زجاجاً بعد خصم عرض المقطع؛ راجع زاوية الفتحة أو عرض البروفيل.');
   const plane=fabricationPlane(cell.polygon),axis=size[0]>=size[1]?0:1,lo=Math.min(...plane.poly.map(p=>p[axis])),hi=Math.max(...plane.poly.map(p=>p[axis]));
   let split:V3[][]|undefined;
   for(const fraction of [.5,.4,.6,.3,.7]){
    const mid=lo+(hi-lo)*fraction;
    const halves=[clipPlane(plane.poly,axis===0?1:0,axis===1?1:0,mid),clipPlane(plane.poly,axis===0?-1:0,axis===1?-1:0,-mid)];
    const mapped=halves.map(poly=>poly.map(plane.map));
    if(mapped.every(poly=>poly.length>=3&&Math.min(...cellSize(poly,face,gap))>0)){split=mapped;break;}
   }
   if(!split)throw Error('تعذر تقسيم وجه القبة غير المنتظمة دون قطعة ضيقة؛ راجع قياسات الموقع أو عرض المقطع.');
   for(const polygon of split)queue.push({cell:{...cell,polygon,shape:'وجه قبة · تقسيم ضمن الحد'},depth:depth+1});
   if(queue.length+cells.length>2600)throw Error('عدد أوجه القبة يتجاوز حد النموذج.');
  }
  warnings.push('أوجه القبة قُسّمت عند الحاجة لتحقيق الحد الأعلى للزجاج مع الفتحة غير المنتظمة؛ راجع اختلاف القطع الطرفية.');
 }
 const projected=cells.reduce((s,c)=>s+area(c.polygon.map(p=>[p[0],p[1]])),0),target=area(boundary);
 if(!cells.length||Math.abs(projected-target)>Math.max(1e-6,target*1e-6))throw Error('تغطية السقف غير مكتملة أو متداخلة؛ لا يمكن اعتماد كميات هذا التقطيع.');
 if(face>=Math.min(W,D)/2)throw Error('عرض المقطع كبير قياساً إلى الفتحة.');
 return {cells,height,xs,ys,warnings};
}
