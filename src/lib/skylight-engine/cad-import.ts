import type {CadModel,Company,Member,Pane,Project,Side,V2,V3} from './skylight';
import {distance,area,cleanPolygon,localPlane,insetPolygon,allowance} from './geometry';
import {arcSegments,curveTolerance} from './curves';
import {assertCadClean} from './cad-audit';
import {sideFixFace,sideUsesFix,validateFixMembers} from './side-fix';
export type CadRole='ignore'|'opening'|`m_${'roof'|Side}`|`t_${'roof'|Side}`|`fix_${'left'|'right'}`|`glass_${'roof'|Side}`;
export type CadEntity={id:string;layer:string;type:string;points:V3[];closed:boolean;curve:boolean};
export type CadFile={name:string;entities:CadEntity[];layers:{name:string;count:number;unsupported:number}[];unitCode:number;warnings:string[]};
type Pair=[number,string];type RecordDXF={type:string;p:Pair[]};
const val=(r:RecordDXF,c:number,f=0)=>{const s=r.p.find(v=>v[0]===c)?.[1];return s===undefined?f:Number(s)},str=(r:RecordDXF,c:number,f='')=>r.p.find(v=>v[0]===c)?.[1]??f;
const point=(r:RecordDXF,c:number):V3=>[val(r,c),val(r,c+10),val(r,c+20)];
const same=(a:V3,b:V3)=>distance(a,b)<1e-7;
const mul=(a:V3,s:number):V3=>a.map(v=>v*s) as V3;
export function parseDxf(text:string,name='drawing.dxf',options:{toleranceMm?:number;unit?:string}={}):CadFile{
 if(text.length>12*1024*1024)throw Error('حد ملف DXF هو 12 ميغابايت.');
 if(text.startsWith('AutoCAD Binary DXF')||/^AC10/.test(text)||text.includes('\0'))throw Error('ملف DWG أو DXF ثنائي غير مدعوم. احفظه من AutoCAD بصيغة ASCII DXF.');
 const lines=text.replace(/^\uFEFF/,'').replaceAll('\r','').split('\n'),pairs:Pair[]=[];
 for(let i=0;i+1<lines.length;i+=2){if(!lines[i].trim()&&!lines[i+1].trim())continue;const code=Number(lines[i].trim());if(!Number.isInteger(code))throw Error('تنسيق DXF غير صالح. اختر ASCII DXF.');pairs.push([code,lines[i+1].trim()]);}
 if(!pairs.some(([c,v])=>c===0&&v==='SECTION'))throw Error('لا يحتوي الملف على أقسام DXF.');
 let unitCode=0;const ui=pairs.findIndex(([c,v])=>c===9&&v==='$INSUNITS');if(ui>=0)unitCode=Number(pairs[ui+1]?.[1]??0);
 const toleranceMm=curveTolerance(options.toleranceMm),unitScale=cadUnitScale[options.unit??detectedUnit(unitCode)]??.001;
 const records:RecordDXF[]=[];for(const [code,value]of pairs){if(code===0)records.push({type:value,p:[]});else records.at(-1)?.p.push([code,value]);}
 const blocks=new Map<string,{base:V3;records:RecordDXF[]}>(),entityRecords:RecordDXF[]=[];let section='',block:{base:V3;records:RecordDXF[]}|undefined;
 for(const r of records){if(r.type==='SECTION'){section=str(r,2);continue;}if(r.type==='ENDSEC'){section='';continue;}if(section==='BLOCKS'){if(r.type==='BLOCK'){block={base:point(r,10),records:[]};blocks.set(str(r,2),block);}else if(r.type==='ENDBLK')block=undefined;else block?.records.push(r);}else if(section==='ENTITIES')entityRecords.push(r);}
 let totalPoints=0;const entities:CadEntity[]=[],unsupported=new Map<string,number>(),warnings:string[]=[],ignoredTypes=new Set(['TEXT','MTEXT','DIMENSION','ATTRIB','ATTDEF','SEQEND','VIEWPORT','POINT','LEADER']);
 const fail=(layer:string,type:string)=>{unsupported.set(layer,(unsupported.get(layer)??0)+1);warnings.push(`العنصر ${type} في الطبقة ${layer} يحتاج تحويله إلى خطوط/Polyline/3DFACE قبل حسابه.`);};
 const expand=(rs:RecordDXF[],transform:(p:V3)=>V3=(p)=>p,inherited='',depth=0,scaleBound=1)=>{
 if(depth>8)throw Error('تداخل Blocks عميق؛ استخدم EXPLODE ثم أعد التصدير.');
 for(let i=0;i<rs.length;i++){
  const r=rs[i],layer=str(r,8,'0')==='0'&&inherited?inherited:str(r,8,'0');if(val(r,67)!==0)continue;
  if(r.type==='INSERT'){
   const b=blocks.get(str(r,2));if(!b){fail(layer,'INSERT مفقود');continue;}
   if(val(r,70,1)>1||val(r,71,1)>1){fail(layer,'MINSERT');continue;}
   const origin=point(r,10),sx=val(r,41,1),sy=val(r,42,1),sz=val(r,43,1),a=val(r,50)*Math.PI/180,local=(p:V3):V3=>{const x=(p[0]-b.base[0])*sx,y=(p[1]-b.base[1])*sy;return transform([origin[0]+x*Math.cos(a)-y*Math.sin(a),origin[1]+x*Math.sin(a)+y*Math.cos(a),origin[2]+(p[2]-b.base[2])*sz]);};
   if(Math.abs(val(r,210))>1e-9||Math.abs(val(r,220))>1e-9||Math.abs(val(r,230,1)-1)>1e-9){fail(layer,'INSERT OCS');continue;}expand(b.records,local,layer,depth+1,scaleBound*Math.max(Math.abs(sx),Math.abs(sy),Math.abs(sz)));continue;
  }
  if(ignoredTypes.has(r.type))continue;
  if(['LWPOLYLINE','CIRCLE','ARC','ELLIPSE'].includes(r.type)&&(Math.abs(val(r,210))>1e-9||Math.abs(val(r,220))>1e-9||Math.abs(val(r,230,1)-1)>1e-9)){fail(layer,`${r.type} OCS`);continue;}
  let points:V3[]=[],closed=false,curve=false;
  if(r.type==='LINE')points=[point(r,10),point(r,11)];
  else if(r.type==='3DFACE'){points=[point(r,10),point(r,11),point(r,12),point(r,13)];if(same(points[2],points[3]))points.pop();closed=true;}
  else if(r.type==='LWPOLYLINE'||r.type==='POLYLINE'){
   const vertices:{point:V3;bulge:number}[]=[];
   if(r.type==='POLYLINE'){
    if(val(r,70)&(16|64)){fail(layer,'Mesh POLYLINE');while(i+1<rs.length&&rs[i+1].type==='VERTEX')i++;continue;}
    while(i+1<rs.length&&rs[i+1].type==='VERTEX'){const v=rs[++i];vertices.push({point:point(v,10),bulge:val(v,42)});}
   }else for(const [code,value]of r.p){if(code===10)vertices.push({point:[Number(value),0,val(r,38)],bulge:0});else if(code===20&&vertices.length)vertices.at(-1)!.point[1]=Number(value);else if(code===42&&vertices.length)vertices.at(-1)!.bulge=Number(value);}
   closed=!!(val(r,70)&1);
   for(let j=0;j<vertices.length;j++){
    const v=vertices[j],next=vertices[(j+1)%vertices.length];points.push(v.point);
    if((j===vertices.length-1&&!closed)||Math.abs(v.bulge)<1e-10)continue;
    curve=true;const a=v.point,b=next.point,dx=b[0]-a[0],dy=b[1]-a[1],chord=Math.hypot(dx,dy),theta=4*Math.atan(v.bulge),off=chord*(1-v.bulge*v.bulge)/(4*v.bulge),cx=(a[0]+b[0])/2-dy/chord*off,cy=(a[1]+b[1])/2+dx/chord*off,rad=Math.hypot(a[0]-cx,a[1]-cy),start=Math.atan2(a[1]-cy,a[0]-cx),steps=Math.max(2,Math.ceil(Math.abs(theta)/Math.PI*64),arcSegments(rad*unitScale*scaleBound,theta,toleranceMm));if(steps>4096)throw Error('المنحنى يحتاج أكثر من 4096 نقطة بالدقة المحددة؛ جزّئ الملف أو اختر سماحية أكبر.');
    for(let k=1;k<steps;k++){const t=k/steps;points.push([cx+rad*Math.cos(start+theta*t),cy+rad*Math.sin(start+theta*t),a[2]+(b[2]-a[2])*t]);}
   }
  }else if(['CIRCLE','ARC','ELLIPSE'].includes(r.type)){
   const c=point(r,10);curve=true;let start=0,end=2*Math.PI,ux=0,uy=0,vx=0,vy=0;
   if(r.type==='ELLIPSE'){const major=point(r,11),ratio=val(r,40,1);ux=major[0];uy=major[1];vx=-major[1]*ratio;vy=major[0]*ratio;if(Math.abs(major[2])>1e-7){fail(layer,'ELLIPSE مائل');continue;}start=val(r,41,0);end=val(r,42,2*Math.PI);}
   else{ux=val(r,40);vy=ux;if(r.type==='ARC'){start=val(r,50)*Math.PI/180;end=val(r,51)*Math.PI/180;}}
   while(end<start)end+=2*Math.PI;closed=r.type==='CIRCLE'||Math.abs(end-start-2*Math.PI)<1e-7;const steps=Math.max(4,Math.ceil((end-start)/(2*Math.PI)*128),arcSegments(Math.hypot(ux,uy,vx,vy)*unitScale*scaleBound,end-start,toleranceMm));if(steps>4096)throw Error('المنحنى يحتاج أكثر من 4096 نقطة بالدقة المحددة؛ جزّئ الملف أو اختر سماحية أكبر.');
   points=Array.from({length:steps+(closed?0:1)},(_,j)=>{const a=start+(end-start)*j/steps;return[c[0]+ux*Math.cos(a)+vx*Math.sin(a),c[1]+uy*Math.cos(a)+vy*Math.sin(a),c[2]] as V3;});
  }else{fail(layer,r.type);continue;}
  points=points.map(transform).filter((v,j,a)=>j===0||!same(v,a[j-1]));if(closed&&points.length>2&&same(points[0],points.at(-1)!))points.pop();
  if(points.some(p=>p.some(v=>!Number.isFinite(v))))throw Error('يوجد إحداثي غير صالح داخل DXF.');
  totalPoints+=points.length;if(totalPoints>200000)throw Error('أكثر من 200000 نقطة هندسية؛ اعزل السكايلايت أو اختر سماحية أكبر للمنحنيات.');
  if(points.length>=2)entities.push({id:`CAD${entities.length+1}`,layer,type:r.type,points,closed,curve});
  if(entities.length>22000)throw Error('أكثر من 22000 عنصر؛ ارفع ملفاً يحتوي على السكايلايت وحده.');
 }
 };
 expand(entityRecords);
 const layers=new Map<string,{name:string;count:number;unsupported:number}>();for(const e of entities){const x=layers.get(e.layer)??{name:e.layer,count:0,unsupported:unsupported.get(e.layer)??0};x.count++;layers.set(e.layer,x);}for(const [name,count]of unsupported)if(!layers.has(name))layers.set(name,{name,count:0,unsupported:count});
 if(!entities.length)throw Error('لم تُقرأ عناصر هندسية مدعومة؛ صدّر Model space من AutoCAD بصيغة DXF.');
 if(entities.some(e=>e.curve))warnings.push(`المنحنيات ممثلة بخطوط قصيرة بسماحية وترية ${toleranceMm} ملم للوحدة المختارة؛ الأطوال والمساحات تقريبية وتحتاج قالب القص.`);
 return{name,entities,layers:[...layers.values()],unitCode,warnings:[...new Set(warnings)].slice(0,24)};
}
export function defaultCadRoles(file:CadFile):Record<string,CadRole>{return Object.fromEntries(file.layers.map(l=>{
 const n=l.name.toUpperCase();let role:CadRole='ignore';const group:'roof'|Side=/LEFT/.test(n)?'left':/RIGHT/.test(n)?'right':/LOW/.test(n)?'low':/HIGH/.test(n)?'high':'roof';
 if(/OPENING|BOUNDARY/.test(n))role='opening';else if(/SURFACE|DIMS|NOTES/.test(n))role='ignore';else if(/GLASS/.test(n))role=`glass_${group}`;else if(/4500|FIX/.test(n))role=`fix_${group==='right'?'right':'left'}`;else if(/MULLION|^M(_|$)/.test(n))role=`m_${group}`;else if(/TRANSOM|^T(_|$)/.test(n))role=`t_${group}`;return[l.name,role];}));}
export const cadUnitScale:Record<string,number>={mm:.001,cm:.01,m:1,in:.0254,ft:.3048};
export const detectedUnit=(n:number)=>({4:'mm',5:'cm',6:'m',1:'in',2:'ft'} as Record<number,string>)[n]??'';
function traceClosedLines(entities:CadEntity[]):V3[][]{
 const key=(v:V3)=>v.map(n=>n.toFixed(6)).join(','),lines=entities.flatMap(e=>e.points.slice(1).map((b,i)=>({a:e.points[i],b}))),nodes=new Map<string,{point:V3;links:number[]}>();
 for(let i=0;i<lines.length;i++)for(const p of [lines[i].a,lines[i].b]){const k=key(p),n=nodes.get(k)??{point:p,links:[]};n.links.push(i);nodes.set(k,n);}
 if([...nodes.values()].some(n=>n.links.length!==2))throw Error('طبقة الزجاج تحتوي خطوطاً مفتوحة أو متفرعة. استخدم Polyline مغلقاً لكل لوح.');
 const used=new Set<number>(),out:V3[][]=[];for(let i=0;i<lines.length;i++){if(used.has(i))continue;const poly:V3[]=[],start=key(lines[i].a);let at=start,index=i;for(let guard=0;guard<=lines.length;guard++){used.add(index);const edge=lines[index],v=key(edge.a)===at?edge.b:edge.a;poly.push(nodes.get(at)!.point);at=key(v);if(at===start)break;index=nodes.get(at)!.links.find(j=>!used.has(j))??-1;if(index<0)throw Error('تعذر إغلاق مضلع الزجاج.');}if(poly.length>=3)out.push(poly);}return out;
}
export function buildCadModel(file:CadFile,roles:Record<string,CadRole>,unit:string,mode:'opening'|'model',company:Company,project:Project,glassMode:'cut'|'axes'='cut',lift2d=true):CadModel{
 const scale=cadUnitScale[unit];if(!scale)throw Error('اختر وحدة الرسم: ملم أو سم أو متر.');
 if(mode==='model'&&file.entities.some(e=>roles[e.layer]?.startsWith('fix_')&&!sideUsesFix(project,roles[e.layer].slice(4) as Member['group'])))throw Error('مقطع FIX 4500 بين فريم السكايلايت والزجاج في أجناب سلوب الميل فقط. صحح نوع التصميم أو تصنيف الطبقة قبل تطبيق الملف.');
 for(const l of file.layers)if(roles[l.name]&&roles[l.name]!=='ignore'&&l.unsupported)throw Error(`الطبقة ${l.name} تحتوي ${l.unsupported} عنصراً غير مقروء. حوّلها في AutoCAD قبل حساب هذه الطبقة.`);
 const selected=file.entities.filter(e=>roles[e.layer]&&roles[e.layer]!=='ignore').map(e=>({...e,points:e.points.map(p=>mul(p,scale))}));
 let contours=selected.filter(e=>roles[e.layer]==='opening'&&e.closed).map(e=>e.points.map(p=>[p[0],p[1]] as V2));
 const openingLines=selected.filter(e=>roles[e.layer]==='opening'&&!e.closed);if(!contours.length&&openingLines.length)contours=traceClosedLines(openingLines).map(p=>p.map(v=>[v[0],v[1]] as V2));
 const originalContourCount=contours.length;contours=[...new Map(contours.map(p=>{const q=cleanPolygon(p);return[q.map(v=>v.map(x=>x.toFixed(6)).join(',')).sort().join('|'),q] as const;})).values()];const duplicateOpenings=originalContourCount-contours.length;
 if(contours.length!==1)throw Error('اختر طبقة تحتوي محيط فتحة واحداً مغلقاً. يمكن تجميع خطوط محيط مغلق تلقائياً.');
 const contour=cleanPolygon(contours[0]),x0=Math.min(...contour.map(p=>p[0])),y0=Math.min(...contour.map(p=>p[1])),opening=contour.map(([x,y])=>[x-x0,y-y0] as V2),W=Math.max(...opening.map(p=>p[0])),D=Math.max(...opening.map(p=>p[1]));
 if(W<.3||D<.3||W>50||D>50||area(opening)<.01)throw Error('مقاس الفتحة خارج 0.3–50م. راجع وحدة الرسم.');
 const warnings=file.warnings.filter(w=>!w.includes('يحتاج تحويله'));if(duplicateOpenings)warnings.push(`تدقيق CAD: حُذف ${duplicateOpenings} تكرار مطابق لمحيط الفتحة.`);
 const members:Member[]=[],panes:Pane[]=[];const norm=(v:V3):V3=>[v[0]-x0,v[1]-y0,v[2]];
 const roofElements=selected.filter(e=>roles[e.layer].endsWith('_roof')),allFlat=roofElements.length>0&&roofElements.every(e=>e.points.every(v=>Math.abs(v[2])<1e-7));
 if(mode==='model'&&allFlat&&lift2d&&(project.heightMode??'slope')!=='slope')throw Error('رفع مسقط CAD إلى ميل واحد متاح لسلوب الميل فقط. لباقي الأشكال اختر الاحتفاظ بإحداثيات الملف الثلاثية الأبعاد.');
 if((mode==='opening'||allFlat&&lift2d)&&(!Number.isFinite(project.low+project.high)||project.low<10||project.high>300||project.high<project.low))throw Error('راجع ارتفاعات الاستيراد: 10–300سم، المرتفع لا يقل عن المنخفض.');
 const lift=(p:V3,group:Member['group']):V3=>{const q=norm(p);return allFlat&&lift2d&&group==='roof'?[q[0],q[1],project.low/100+(project.high-project.low)/100*q[1]/D]:q;};

 for(const e of selected){const role=roles[e.layer];if(role==='opening'||role==='ignore'||role.startsWith('glass'))continue;const [kind,group]=role.split('_') as [Member['kind'],Member['group']];if(e.closed)throw Error(`طبقة ${e.layer}: البروفيلات تحتاج محاور مفتوحة لا حدود مقطع مغلقة.`);const points=e.points.map(p=>lift(p,group));
  if(e.curve){members.push({id:e.id,kind,group,faceWidth:kind==='fix'?sideFixFace(project,company.face,company.bite)/100:undefined,a:points[0],b:points.at(-1)!,path:points,length:points.slice(1).reduce((s,p,i)=>s+distance(points[i],p),0),curved:true,sourceLayer:e.layer,role:'مسار CAD منحني / طول تقريبي'});}
  else for(let i=0;i<points.length-1;i++){const a=points[i],b=points[i+1];if(distance(a,b)>1e-7)members.push({id:`${e.id}-${i+1}`,kind,group,faceWidth:kind==='fix'?sideFixFace(project,company.face,company.bite)/100:undefined,a,b,length:distance(a,b),sourceLayer:e.layer,role:'محور بروفيل من CAD'});}
 }
 for(const l of file.layers){const role=roles[l.name];if(!role?.startsWith('glass'))continue;const group=role.slice(6) as Pane['group'],entities=selected.filter(e=>e.layer===l.name),closed=entities.filter(e=>e.closed),lines=entities.filter(e=>!e.closed);
  const polys=closed.length?closed.map(e=>e.points):traceClosedLines(lines);if(!polys.length)throw Error(`طبقة ${l.name} لا تحتوي زجاجاً مغلقاً.`);
  if(closed.length&&lines.length)warnings.push(`طبقة ${l.name}: حُسبت المضلعات المغلقة فقط وتجاهلت خطوط الزجاج لتفادي التكرار.`);
  for(let i=0;i<polys.length;i++){const points=polys[i].map(p=>lift(p,group)),plane=localPlane(points);if(!plane.flat)throw Error(`لوح ${l.name} غير مستوٍ. قسّمه إلى ألواح مسطحة.`);let cut=plane.poly;if(glassMode==='axes')cut=allowance(insetPolygon(cut,company.face/200),company.bite/100);if(cut.length<3||area(cut)<1e-8)throw Error('لوح CAD أصغر من خصم البروفيل.');const polygon=cut.map(plane.map);const xs=cut.map(p=>p[0]),ys=cut.map(p=>p[1]);panes.push({id:`CADG${panes.length+1}`,group,polygon,cut,width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys),area:area(cut),perimeter:polygon.reduce((s,p,j)=>s+distance(p,polygon[(j+1)%polygon.length]),0),source:'cad',sourceLayer:l.name,shape:`${polygon.length} أضلاع`});}
 }
 if(mode==='model')validateFixMembers(project,members);
 if(mode==='model'&&(!members.length||!panes.length))throw Error('النموذج الكامل يحتاج طبقة محاور M/T وطبقة زجاج مغلق. أو اختر «توليد من محيط الفتحة».');
 if(allFlat&&lift2d&&mode==='model')warnings.push('ملف السقف مسقط 2D: رُفعت إحداثياته إلى ميل الارتفاعات المحددة وقت الاستيراد. تغيير الميل يحتاج إعادة تطبيق الملف.');
 if(mode==='model')warnings.push(glassMode==='cut'?'مضلعات GLASS مقاسات قص نهائية؛ لم تضف زيادة دخول أخرى.':`مضلعات GLASS محاور خلايا؛ خُصم البروفيل وأضيف ${company.bite}سم مرة واحدة لكل بُعد.`);
 const model={name:file.name,mode,opening,members,panes,warnings,sourceUnits:unit};return mode==='model'?assertCadClean(model):model;
}
