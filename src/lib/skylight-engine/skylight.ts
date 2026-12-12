import {distance,area,centroid,cleanPolygon,clipConvex,insetPolygon,allowance,isConvex,verticalIntervals,localPlane,fabricationPlane} from './geometry';
import {roofLayout,configurationIssue} from './roof-layout';
import {checkPaneSize,checkRoofSymmetry,type RoofSymmetry} from './design-rules';
import {optimizedStock} from './stock-optimizer';
import {arcSegments,curveTolerance} from './curves';
import {assertCadClean,type CadAudit} from './cad-audit';
import {resolveOpening,openingInPlan} from './opening';
import {segmentUnionLength,profileFinishKey} from './finishes';
import {sideFixFace,usesSideFix,sideUsesFix,validateFixMembers,normalizeSideFix,validateSideFix} from './side-fix';
import {buildCurb,followRoofCurb,curbQuantities,validateCurb,type Curb,type CurbSpec} from './curb';
import {circularGlassBase,type VerticalCylinder} from './circular-glass-base';
import {validateGlassBase,glassBaseReport,type GlassBase} from './glass-base';
import {selectedEnclosureSides} from './enclosure';
import {curvedPane,curvePoint,type Cylinder} from './surface-layout';
export type V2 = [number, number];
export type V3 = [number, number, number];
export type Side = 'left' | 'right' | 'low' | 'high';
export type Opening = 'rectangle'|'square'|'triangle'|'circle'|'polygon'|'custom';
export type CutMode = 'equal'|'mixed'|'shape'|'custom';
export type PaneShape = 'triangle'|'square'|'rectangle'|'circle'|'oval'|'pentagon'|'hexagon'|'heptagon'|'octagon';
export type HeightMode = 'slope'|'pyramid'|'dome'|'gable'|'hipridge'|'barrel'|'quartervault'|'radial';
export type CadModel = {name:string;mode:'opening'|'model';opening:V2[];members:Member[];panes:Pane[];warnings:string[];sourceUnits:string;audit?:CadAudit};
export type Project = { screwCount?:number; memberFinishes?:Record<string,'cap'|'silicone'>; length:number; width:number; systemId?:string; glassBaseHeight?:number; sideSelection?:'manual'; sideFixFace?:number; sideFixSetback?:number; curb?:CurbSpec; polygonCount?:number; polygonRadius?:number; ridgeRatio?:number; vaultSegments?:number; radialRings?:number; vaultGlazing?:'segmented'|'curved'; circleRadius?:number; openingSides?:number[]; openingDiagonal?:number; openingSurvey?:'regular'|'measured'; curveToleranceMm?:number; low:number; high:number; fall:'width'|'length'; sides:Side[]; opening?:Opening; cutMode?:CutMode; paneShape?:PaneShape; heightMode?:HeightMode; cad?:CadModel };
export type Company = {
  name: string; subtitle: string; logo: string; face: number; bite: number; limit: number; limitOther?: number;
  cap: 'm' | 'all'; connectorLength: number | null; gasketRuns: number; pressureRuns: number;
  fixGasketRuns: number; bracketsPerEnd: number; extraBrackets: number;
  screwSpacing: number | null; screwOffset: number; screwsPerConnector: number; screwsPerBracket: number;
  sealant: 'perimeter' | 'transoms' | 'all'; perimeterSealant?:boolean; waste: number;
};
export const defaultProject: Project = {length:14,width:5,low:45,high:60,fall:'width',sides:[],opening:'rectangle',cutMode:'equal',paneShape:'rectangle',heightMode:'slope'};
export const defaultCompany: Company = {
  name:'خبراء الومكس',subtitle:'للألمنيوم والزجاج',logo:'/logos/AlumexLogo.svg',face:6,bite:1.5,limit:100,
  cap:'all',connectorLength:null,gasketRuns:1,pressureRuns:2,fixGasketRuns:1,
  bracketsPerEnd:1,extraBrackets:0,screwSpacing:null,screwOffset:5,screwsPerConnector:0,screwsPerBracket:0,
  sealant:'transoms',perimeterSealant:true,waste:0,
};
export const sideNames: Record<Side,string> = {left:'الجانب الأيسر',right:'الجانب الأيمن',low:'الواجهة المنخفضة',high:'الواجهة المرتفعة'};
export type Member = {id:string; kind:'m'|'t'|'edge'|'fix'; group:'roof'|Side; a:V3; b:V3; length:number; faceWidth?:number; finish?:'cap'|'silicone'; connectorCross?:boolean; path?:V3[]; role?:string; curved?:boolean; verticalCurve?:VerticalCylinder; curve?:Cylinder; normal?:V3; joints?:[V3,V3];sourceLayer?:string};
export type Pane = {id:string; group:'roof'|Side; polygon:V3[]; cut:V2[]; width:number; height:number; area:number; perimeter:number; limit?:number; shape?:string; source?:'generated'|'cad'; note?:string; framePolygon?:V3[];sourceLayer?:string;curve?:Cylinder;verticalCurve?:VerticalCylinder};
export type StockPattern = {cuts:number[]; quantity:number; waste:number; countsAsFull:boolean; fits:boolean};
export type StockPlan = {stockLength:number; threshold:number; kerf:number; patterns:StockPattern[];optimization?:{rods:number;lowerBound:number;optimal:boolean;searchNodes:number}};
export type Quantity = {id:string; label:string; ar:string; unit:'m'|'m²'|'m³'|'pcs'|'USD'; value:number|null; basis:string; provisional:boolean; stock?:StockPlan};
export type Design = { glassBase?:GlassBase; systemMetrics?:import('./surface-layout').SystemMetrics;curb:Curb; project:Project; company:Company; W:number; D:number; run:number; k:number; nx:number; ny:number; stepX:number; stepY:number; glassX:number; glassY:number; members:Member[]; panes:Pane[]; rows:Quantity[]; area:number; roofArea:number; sideArea:number; facadeArea:number; fixArea:number; mLength:number; tLength:number; roofMLength:number; facadeMLength:number; roofTLength:number; facadeTLength:number; floorBrackets:number; wallBrackets:number; frame:number; fixFrame:number; slope:number; warnings:string[]; connections:number; brackets:number; sideMLength:number; sideTLength:number; openingPolygon:V2[]; openingArea:number; sectionPath:V3[]; sectionPaths:V3[][]; imported:boolean; roofCount:number; roofFramePolygons:V3[][]; roofSymmetry?:RoofSymmetry };
const finite = (n:unknown): n is number => typeof n==='number' && Number.isFinite(n);
const inRange=(n:unknown,min:number,max:number)=>finite(n)&&n>=min&&n<=max;
export function validateCompany(c:Company) {
  if(!c || typeof c.name!=='string' || c.name.length>100 || typeof c.subtitle!=='string'||c.subtitle.length>140 || typeof c.logo!=='string') throw Error('بيانات الشركة غير صالحة.');
  if(c.logo && !(/^(\/api\/logo\/[a-zA-Z0-9._-]+|\/khubara-alumex-logo\.(png|jpg)|\/logos\/AlumexLogo\.svg)$/.test(c.logo))) throw Error('رابط الشعار غير صالح.');
  if(!inRange(c.face,2,15)||!inRange(c.bite,0,7)||c.bite>=c.face) throw Error('عرض البروفيل يجب أن يكون أكبر من زيادة بُعد قص الزجاج.');
  if(!finite(c.limit)||c.limit<=0||c.limit>600||c.limitOther!==undefined&&(!finite(c.limitOther)||c.limitOther<=0||c.limitOther>600)) throw Error('أبعاد الزجاج يجب أن تكون أكبر من صفر ولا تتجاوز 600 سم.');
  if(!['m','all'].includes(c.cap)||!['perimeter','transoms','all'].includes(c.sealant)) throw Error('اختر طريقة حساب صحيحة.');
  for(const key of ['gasketRuns','pressureRuns','fixGasketRuns','bracketsPerEnd','extraBrackets','screwsPerConnector','screwsPerBracket'] as const) if(!inRange(c[key],0,100)||!Number.isInteger(c[key])) throw Error('عدد المسارات والمثبتات يجب أن يكون عدداً صحيحاً من 0 إلى 100.');
  if(c.connectorLength!==null&&!inRange(c.connectorLength,0.1,100)) throw Error('طول الوصلة بين 0.1 و100 سم.');
  if(c.screwSpacing!==null&&!inRange(c.screwSpacing,1,100)) throw Error('تباعد البراغي بين 1 و100 سم.');
  if(c.perimeterSealant!==undefined&&typeof c.perimeterSealant!=='boolean')throw Error('اختيار عزل المحيط غير صالح.');
  if(!inRange(c.screwOffset,0,30)||!inRange(c.waste,0,30)) throw Error('راجع بعد البرغي عن الطرف أو نسبة الهدر.');
}
export function validateProject(p:Project) {
 if(!p||typeof p!=='object')throw Error('بيانات المشروع غير صالحة.');
 if(p.memberFinishes!==undefined&&(!p.memberFinishes||typeof p.memberFinishes!=='object'||Array.isArray(p.memberFinishes)||Object.keys(p.memberFinishes).length>10000||Object.entries(p.memberFinishes).some(([k,v])=>k.length>50000||!['cap','silicone'].includes(v))))throw Error('تشطيب البروفيل غير صالح.');
  curveTolerance(p?.curveToleranceMm);validateCurb(p);validateGlassBase(p);validateSideFix(p);
 if(p?.polygonCount!==undefined&&(!Number.isInteger(p.polygonCount)||p.polygonCount<5||p.polygonCount>32))throw Error('عدد أضلاع المضلع من 5 إلى 32.');
 if(p?.polygonRadius!==undefined&&!inRange(p.polygonRadius,.15,25))throw Error('نصف قطر المضلع بين 0.15 و25 متر.');
 if(p?.ridgeRatio!==undefined&&!inRange(p.ridgeRatio,.05,.95))throw Error('طول خط القمة بين 5% و95% من امتداد النظام.');
 for(const key of ['vaultSegments','radialRings'] as const)if(p?.[key]!==undefined&&(!Number.isInteger(p[key])||!inRange(p[key],key==='vaultSegments'?2:1,key==='vaultSegments'?64:24)))throw Error('راجع عدد تقسيمات القبو وحلقات القبة.');
 if(p?.vaultGlazing!==undefined&&!['segmented','curved'].includes(p.vaultGlazing))throw Error('اختر تنفيذ القبو المضلّع أو المنحني.');
 if(p?.openingSurvey!==undefined&&!['regular','measured'].includes(p.openingSurvey))throw Error('اختر حالة أبعاد الفتحة بصورة صحيحة.');
 if((p?.openingSurvey!=='regular'||!['rectangle','square'].includes(p.opening??'rectangle'))&&p?.openingSides!==undefined&&(!Array.isArray(p.openingSides)||p.openingSides.length!==(p.opening==='triangle'?3:p.opening==='polygon'?p.polygonCount??8:4)||p.openingSides.some(v=>!inRange(v,p.opening==='polygon'?.01:.3,50))))throw Error('أدخل جميع قياسات أضلاع الفتحة بين 0.30 و50 متر.');
 if(p?.openingSurvey!=='regular'&&p?.openingDiagonal!==undefined&&!inRange(p.openingDiagonal,.001,100))throw Error('أدخل قياساً صالحاً للقطر AC.');
  if(p?.screwCount!==undefined&&(!Number.isInteger(p.screwCount)||!inRange(p.screwCount,0,1000000)))throw Error('عدد البراغي يجب أن يكون عدداً صحيحاً من 0 إلى 1000000.');
  if(!p||!inRange(p.length,0.3,50)||!inRange(p.width,0.3,50)) throw Error('أدخل طولاً وعرضاً بين 0.30 و50 متر.');
  if(p.opening==='circle'&&p.circleRadius!==undefined&&!inRange(p.circleRadius,.15,25))throw Error('أدخل نصف قطر صالحاً بين 0.15 و25 متر.');
  if(!inRange(p.low,p.cad?.mode==='model'?-100000:0,p.cad?.mode==='model'?100000:2000)||!inRange(p.high,p.cad?.mode==='model'?-100000:0,p.cad?.mode==='model'?100000:2000)||p.high<p.low) throw Error('الارتفاعات فوق القاعدة بين 0 و2000 سم، والنقطة العليا لا تقل عن الدنيا.');
  if(!['width','length'].includes(p.fall)||!Array.isArray(p.sides)||p.sides.some(s=>!Object.hasOwn(sideNames,s))||new Set(p.sides).size!==p.sides.length) throw Error('اختيار اتجاه الميل أو الفكس غير صالح.');
  if(p.sideSelection!==undefined&&p.sideSelection!=='manual')throw Error('اختيار الأجناب والواجهات غير صالح.');
}
export const polygonArea=(p:V2[])=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-a[1]*b[0]},0))/2;
export function planStock(cuts:number[],stockLength:number,threshold:number,kerf=.004):StockPlan {
 return optimizedStock(cuts,stockLength,threshold,kerf);
}
export function clip(poly:V2[], nx:number,ny:number,c:number):V2[] {
  const out:V2[]=[];
  for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length],da=nx*a[0]+ny*a[1]-c,db=nx*b[0]+ny*b[1]-c;
    if(da>=-1e-9)out.push(a);
    if((da>1e-9&&db< -1e-9)||(da< -1e-9&&db>1e-9)) {const t=da/(da-db);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}
  }
  return out.filter((a,i)=>i===0||Math.hypot(a[0]-out[i-1][0],a[1]-out[i-1][1])>1e-8);
}
export function inset(poly:V2[],amount:number):V2[] {
  let result=poly;
  for(let i=0;i<poly.length&&result.length>=3;i++){
    const a=poly[i],b=poly[(i+1)%poly.length],dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);
    if(l>1e-9) result=clip(result,-dy/l,dx/l,(-dy*a[0]+dx*a[1])/l+amount);
  }
  return result;
}
export function pane(id:string,group:Pane['group'],cut:V2[],map:(p:V2)=>V3):Pane {
  const xs=cut.map(p=>p[0]),ys=cut.map(p=>p[1]);
  return {id,group,cut,polygon:cut.map(map),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys),area:polygonArea(cut),perimeter:cut.reduce((s,a,i)=>{const b=cut[(i+1)%cut.length];return s+Math.hypot(a[0]-b[0],a[1]-b[1])},0)};
}
export function orderQuantity(q:Quantity,waste:number){if(q.value===null||q.unit==='USD'||(q.id==='screws'||q.id==='brackets'))return q.value;if(q.stock)return stockCharge(q.stock);const v=q.value*(1+waste/100);return q.unit==='pcs'?Math.ceil(v-1e-9):v;}
export function stockCharge(plan:StockPlan){return plan.patterns.reduce((s,p)=>s+p.quantity*(p.countsAsFull?plan.stockLength:p.cuts.reduce((s,c)=>s+c,0)),0);}
export const fmt=(n:number,d=2)=>n.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d});

export const openingNames:Record<Opening,string>={rectangle:'فتحة مستطيلة',square:'فتحة مربعة',triangle:'فتحة مثلثة',circle:'فتحة دائرية',polygon:'فتحة مضلعة منتظمة',custom:'غير ذلك · AutoCAD'};
export const cutNames:Record<CutMode,string>={equal:'تقطيعات متناظرة بالشكل',mixed:'تقطيعان بحدّين مختلفين',shape:'أشكال هندسية',custom:'غير ذلك · AutoCAD'};
export const shapeNames:Record<PaneShape,string>={triangle:'مثلث',square:'مربع',rectangle:'مستطيل',circle:'دائري',oval:'بيضوي',pentagon:'خماسي منتظم',hexagon:'سداسي',heptagon:'سباعي منتظم',octagon:'ثماني منتظم'};
export const heightNames:Record<HeightMode,string>={slope:'سلوب ميل',pyramid:'هرمي',dome:'قبة مضلّعة',gable:'جملوني · Gable Ridge',hipridge:'أربعة ميول وخط قمة · Hip Ridge',barrel:'قبو طولي · Barrel Vault',quartervault:'قبو جانبي · Quarter Vault',radial:'قبة شعاعية · Polydome'};
export const memberName=(m:Member)=>m.kind==='m'?'Mullion · M':m.kind==='t'?'Transom · T':m.kind==='fix'?'FIX 4500':'حافة خاصة';
function regular(n:number,cx:number,cy:number,rx:number,ry:number):V2[]{return Array.from({length:n},(_,i)=>{const a=2*Math.PI*i/n-Math.PI/2;return[cx+rx*Math.cos(a),cy+ry*Math.sin(a)] as V2})}
function memberKey(a:V3,b:V3){return[a,b].map(v=>v.map(n=>+n.toFixed(7)).join(',')).sort().join('|')}
export function calculate(project:Project,company:Company):Design{
 project=normalizeSideFix(project);
 if(project.cad&&project.opening!=='custom'&&project.cutMode!=='custom')project={...project,cad:undefined};
 if(project.cad?.mode==='model')project={...project,cad:assertCadClean(project.cad)};
 validateProject(project);validateCompany(company);company={...company,cap:'all'};
 if(usesSideFix(project)&&selectedEnclosureSides(project).some(side=>side==='left'||side==='right')&&project.cad?.mode!=='model'&&(sideFixFace(project,company.face,company.bite)>company.face||sideFixFace(project,company.face,company.bite)<=company.bite))throw Error('عرض وجه 4500 يجب أن يكون أكبر من زيادة قص الزجاج ولا يتجاوز عرض الفريم الخارجي.');
 for(const [v,allowed] of [[project.opening,Object.keys(openingNames)],[project.cutMode,Object.keys(cutNames)],[project.paneShape,Object.keys(shapeNames)],[project.heightMode,Object.keys(heightNames)]] as [string|undefined,string[]][])if(v!==undefined&&!allowed.includes(v))throw Error('خيار التصميم غير صالح.');
 if((project.opening==='custom'||project.cutMode==='custom')&&!project.cad)throw Error('ارفع ملف DXF وحدد الطبقات قبل بدء التصميم.');
 if(project.cutMode==='custom'&&project.cad?.mode!=='model')throw Error('التقطيع من CAD يحتاج نموذجاً مكتمل البروفيلات والزجاج؛ محيط الفتحة وحده لا يحدد التقطيع.');
 const openingType=project.opening??'rectangle',mode=project.heightMode??'slope';
 if(openingType==='circle'&&!project.cad){const r=project.circleRadius??project.length/2;project={...project,circleRadius:r,length:2*r,width:2*r};}
 const survey=!project.cad&&openingType!=='circle'?resolveOpening(project):undefined;
 if(survey)project={...project,length:survey.length,width:survey.width,...(openingType==='polygon'?{polygonRadius:survey.radius}:{})};
 let W=project.fall==='width'?project.length:project.width,D=project.fall==='width'?project.width:project.length;
 if(openingType==='circle')W=D=2*(project.circleRadius??project.length/2);

 const low=project.low/100,high=project.high/100,drop=high-low,gap=(company.face-company.bite)/100,limit=Math.min(company.limit,company.limitOther??company.limit)/100,limitLong=Math.max(company.limit,company.limitOther??company.limit)/100,face=company.face/100;
 let openingPolygon:V2[]=openingType==='circle'?regular(Math.max(mode==='slope'?64:12,Math.ceil(arcSegments(W/2,2*Math.PI,curveTolerance(project.curveToleranceMm)/(mode==='slope'?Math.max(1,Math.hypot(1,drop/D)):1))/4)*4),W/2,D/2,W/2,D/2):[[0,0],[W,0],[W,D],[0,D]];
 if(survey)openingPolygon=openingInPlan(project,survey.polygon,survey.length);
 const warnings:string[]=[];
 if(survey&&['square','rectangle'].includes(openingType)&&!survey.rectangle){
  warnings.push(survey.estimatedDiagonal!==undefined
   ?`فتحة رباعية غير منتظمة: القطر AC تقديري ${fmt(survey.estimatedDiagonal,3)} م من الأضلاع؛ الزوايا والقص والكميات تقديرية حتى إدخال قطر مقاس بالموقع.`
   :'فتحة رباعية غير منتظمة حسب الأضلاع والقطر المدخل؛ لا يمكن ضمان تناظر كامل للشبكة عند الحواف.');
 }
 if(openingPolygon.length>1200)throw Error('الدقة المختارة تنتج محيطاً معقداً جداً؛ اختر سماحية أكبر للمنحنيات.');
 if(project.cad){if(project.cad.opening.length<3||project.cad.opening.length>1200)throw Error('محيط CAD غير صالح.');openingPolygon=cleanPolygon(project.cad.opening);W=Math.max(...openingPolygon.map(v=>v[0]));D=Math.max(...openingPolygon.map(v=>v[1]));if(!Number.isFinite(W+D)||W<=0||D<=0)throw Error('أبعاد CAD غير صالحة.');warnings.push(...project.cad.warnings);}
 const run=Math.hypot(D,drop),k=run/D,imported=project.cad?.mode==='model';
 const members:Member[]=[],panes:Pane[]=[],roofCells:V3[][]=[],keys=new Set<string>();const memberSerial={m:0,t:0,edge:0,fix:0};
 const add=(kind:Member['kind'],a:V3,b:V3,group:Member['group']='roof',role='',dedup=false,path?:V3[])=>{
  const length=path?path.slice(1).reduce((s,p,i)=>s+distance(path[i],p),0):distance(a,b);if(length<1e-7)return;
  const key=`${kind}|${group}|${memberKey(a,b)}`;if(dedup&&keys.has(key))return;keys.add(key);
  members.push({id:`${kind.toUpperCase()}${String(++memberSerial[kind]).padStart(3,'0')}`,kind,group,a,b,length,role,path});
 };
 const makePane=(poly:V3[],group:Pane['group'],max=limit,shape='',note='',depth=0,cutIsReady=false,profileFace=face)=>{
  if(poly.length<3)return;const plane=fabricationPlane(poly);if(!plane.flat)throw Error('اللوح غير مستوٍ؛ يلزم تقسيمه إلى ألواح مسطحة.');
  if(area(plane.poly)<1e-8)return;
  const clear=cutIsReady?plane.poly:insetPolygon(plane.poly,profileFace/2);
  if(clear.length<3||area(clear)<1e-8){if(group!=='roof'){warnings.push('منطقة طرفية في أحد الأجناب لا تترك مساحة زجاج صافية بعد وجوه الألمنيوم؛ تغطيها وجوه الإطار ولا تصدر لها قطعة زجاج صفرية.');return;}throw Error(openingType==='circle'&&mode==='dome'?'أحد أوجه محيط القبة لا يستوعب زجاجاً بعد خصم البروفيل. اختر سماحية منحنيات أكبر لتقليل الأوجه الصغيرة، أو غيّر الأبعاد/التقطيع.':mode==='radial'?'وجه القمة لا يستوعب زجاجاً بعد خصم البروفيل. قلّل حلقات القبة أو أضلاعها أو زد قطرها.':'تقطيع ضيق أو قطعة طرفية لا تستوعب زجاجاً بعد خصم البروفيل. غيّر الأبعاد أو التقطيع.');}
  const cut=cutIsReady?clear:allowance(clear,company.bite/100);if(cut.length<3)return;
  const xs=cut.map(v=>v[0]),ys=cut.map(v=>v[1]),w=Math.max(...xs)-Math.min(...xs),h=Math.max(...ys)-Math.min(...ys);
  const exactReference=project.systemId==='pyramid-steel-grid'&&mode==='pyramid'&&project.cutMode==='equal'&&!project.cad;
  if((w>max+1e-7||h>max+1e-7||Math.min(w,h)>limit+1e-7)&&!cutIsReady&&group!=='roof'&&!exactReference){
   if(depth>=10)throw Error('تعذر تقسيم لوح كبير بما يطابق حد الزجاج.');
   const origin=plane.map([0,0]),axis0=plane.map([1,0]),axis1=plane.map([0,1]);let axis=Math.abs(axis0[2]-origin[2])>Math.abs(axis1[2]-origin[2])?0:1;
   const horizontalSize=axis===0?h:w,splitVertical=horizontalSize>max+1e-7;if(splitVertical){axis=axis===0?1:0;const message='بعض تقطيعات القاعدة الإضافية لا تصطف مع السقف بسبب حد الزجاج؛ يلزم تعديل تقطيع السقف لمطابقتها.';if(!warnings.includes(message))warnings.push(message);}
   const min=Math.min(...plane.poly.map(v=>v[axis])),hi=Math.max(...plane.poly.map(v=>v[axis])),mid=(min+hi)/2;
   for(const sign of [1,-1]){const q=clip(plane.poly,axis===0?sign:0,axis===1?sign:0,sign*mid);if(q.length>=3)makePane(q.map(plane.map),group,max,shape,note,depth+1,false,profileFace);}
   const hits:V2[]=[];for(let i=0;i<plane.poly.length;i++){const a=plane.poly[i],b=plane.poly[(i+1)%plane.poly.length];if((a[axis]-mid)*(b[axis]-mid)<=0&&Math.abs(b[axis]-a[axis])>1e-9){const t=(mid-a[axis])/(b[axis]-a[axis]);hits.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}}if(hits.length>=2)add(sideUsesFix(project,group)?'fix':splitVertical?'m':'t',plane.map(hits[0]),plane.map(hits[1]),group,splitVertical?'تقسيم إضافي لتحقيق حد الزجاج':'تقسيم أفقي لتحقيق حد الزجاج',true);return;
  }
  const next={...pane(`${group==='roof'?'G':'F'}${String(panes.length+1).padStart(3,'0')}`,group,cut,plane.map),limit:max,shape:shape||`${cut.length} أضلاع`,source:cutIsReady?'cad' as const:'generated' as const,note,framePolygon:cutIsReady?undefined:poly};
  // Preserve the user's exact reference grid even when it exceeds the chosen
  // fabrication limit; flag the actual dimensions prominently below.
  if(exactReference)checkPaneSize(next,Math.max(max,w,h));else {checkPaneSize(next,max);if(max>limit+1e-7&&Math.min(w,h)>limit+1e-7)throw Error('لوح السقف يتجاوز البعد الأصغر المحدد للزجاج.');}panes.push(next);
  if(group==='roof'&&!cutIsReady)roofCells.push(poly);
  if(panes.length>2600)throw Error('هذا التصميم ينتج أكثر من 2600 لوح؛ صغّر الفتحة.');
 };
 const issue=configurationIssue(project);if(!imported&&issue)throw Error(issue);
 const shape=project.cutMode==='shape'?project.paneShape??'rectangle':'rectangle';
 const generated=imported?null:roofLayout({W,D,low,high,boundary:openingPolygon,opening:openingType,mode,cuts:project.cutMode??'equal',shape,limit,limitLong,gap,face},project);
 const xGrid=generated?.xs??[0,W],yGrids=generated?.ys??[[0,D]],nx=xGrid.length-1,ny=Math.max(...yGrids.map(g=>g.length-1));let sectionPath:V3[]=[],sectionPaths:V3[][]=[];
 const roof=([x,y]:V2):V3=>[x,y,generated?.height(x,y)??low+drop*y/D];
 const enclosure={...project,sides:selectedEnclosureSides(project)};
 const eaves=openingPolygon.map(p=>roof(p)[2]),directSupport=!imported&&enclosure.sides.length===0,glassBaseOn=project.glassBaseHeight!==undefined&&!imported&&!directSupport,baseBottom=directSupport?Math.min(...eaves):glassBaseOn?Math.min(...eaves)-project.glassBaseHeight!/100:0;
 if(imported){
  const cad=project.cad!;if(cad.members.length>18000||cad.panes.length>2600)throw Error('عدد عناصر CAD يتجاوز حد التصميم.');
  validateFixMembers(project,cad.members);
  if(mode!=='slope'&&cad.members.some(m=>m.kind==='t'))throw Error('مقطع T للسلوب فقط. لهذه الهيئة عيّن طبقات البروفيلات إلى M عند استيراد CAD.');
  for(const m of cad.members){if(!['m','t','fix','edge'].includes(m.kind)||![...m.a,...m.b,m.length].every(Number.isFinite)||m.length<=0||m.faceWidth!==undefined&&(!Number.isFinite(m.faceWidth)||m.faceWidth<.005||m.faceWidth>.15))throw Error('بروفيل CAD غير صالح.');members.push({...m});}
  for(const p of cad.panes){if(p.polygon.length<3||!p.polygon.flat().every(Number.isFinite))throw Error('زجاج CAD غير صالح.');makePane(p.polygon,p.group,limit,p.shape,'مقاس قص مستورد؛ لا تضاف زيادة أخرى',0,true);}
  if(!members.length||!panes.length)throw Error('اختر طبقات البروفيلات وطبقات زجاج مغلق للحصول على جدول كامل.');
  for(const m of members){if(m.normal)continue;const normals=panes.filter(p=>p.group===m.group).map(p=>({n:localPlane(p.polygon).normal,o:p.polygon[0]})).filter(p=>[m.a,m.b].every(v=>Math.abs(v.reduce((s,x,i)=>s+(x-p.o[i])*p.n[i],0))<1e-5)).map(p=>p.n);
   if(!normals.length)continue;const reference=normals[0],n=normals.reduce((s,n)=>{const flip=m.group==='roof'?n[2]<0:n.reduce((s,x,i)=>s+x*reference[i],0)<0;return s.map((v,i)=>v+n[i]*(flip?-1:1)) as V3;},[0,0,0] as V3),length=Math.hypot(...n);if(length>1e-8)m.normal=n.map(v=>v/length) as V3;
  }
  warnings.push('الكميات من محاور البروفيلات ومضلعات قص الزجاج المستوردة فقط. لا يضيف النظام إطاراً أو دخول زجاج إلى نموذج CAD المكتمل.');
  const points:V3[]=[];for(const m of members.filter(m=>m.group==='roof')){const path=m.path??[m.a,m.b];for(let i=0;i<path.length-1;i++){const a=path[i],b=path[i+1];if(Math.abs(a[0]-W/2)<1e-6)points.push(a);if(Math.abs(b[0]-W/2)<1e-6)points.push(b);if((a[0]-W/2)*(b[0]-W/2)<0){const t=(W/2-a[0])/(b[0]-a[0]);points.push([W/2,a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])]);}}}sectionPath=[...new Map(points.sort((a,b)=>b[2]-a[2]).map(p=>[p[1].toFixed(6),p])).values()].sort((a,b)=>a[1]-b[1]);if(sectionPath.length<2)sectionPath=[[W/2,0,low],[W/2,D,high]];
 }else{
  warnings.push(...generated!.warnings);
  for(const cell of generated!.cells){if(cell.curve){const p=curvedPane(`G${String(panes.length+1).padStart(3,'0')}`,cell,company);checkPaneSize(p,cell.limit);panes.push(p);roofCells.push(cell.polygon);}else makePane(cell.polygon,'roof',cell.limit,cell.shape);}
  if(!panes.some(p=>p.group==='roof'))throw Error('التقطيع لا يستوعب أي لوح زجاج بعد احتساب عرض المقطع. لا يمكن إصدار كميات هذا التصميم.');
  if(generated!.ownMembers){for(const m of generated!.ownMembers){add(m.kind,m.a,m.b,m.group,m.role,false,m.path);Object.assign(members.at(-1)!,{length:m.length,curved:m.curved,curve:m.curve,normal:m.normal,joints:m.joints});}}else addRoofMembers(roofCells,mode,shape,add,members);
  const sectionX=isConvex(openingPolygon)?centroid(openingPolygon)[0]:W/2,intervals=verticalIntervals(openingPolygon,sectionX),sectionY=roofCells.flat().filter(p=>Math.abs(p[0]-sectionX)<1e-6).map(p=>p[1]);
  for(const cell of roofCells)for(let i=0;i<cell.length;i++){const a=cell[i],b=cell[(i+1)%cell.length];if((a[0]-sectionX)*(b[0]-sectionX)<0){const t=(sectionX-a[0])/(b[0]-a[0]);sectionY.push(a[1]+t*(b[1]-a[1]));}}
  sectionPaths=intervals.map(([a,b])=>[...new Set([a,b,...sectionY.filter(y=>y>a+1e-8&&y<b-1e-8)].map(y=>+y.toFixed(9)))].sort((a,b)=>a-b).map(y=>roof([sectionX,y])));
  sectionPath=sectionPaths.flat();
  if(glassBaseOn&&openingType==='circle'){
   const circular=circularGlassBase({radius:W/2,centerX:W/2,centerY:D/2,theta0:0,theta1:2*Math.PI,sampling:curveTolerance(project.curveToleranceMm)},baseBottom,theta=>mode==='slope'?roof([W/2+W/2*Math.cos(theta),D/2+D/2*Math.sin(theta)])[2]:Math.min(...eaves),company,enclosure.sides);
   for(const m of circular.members){add(m.kind,m.a,m.b,m.group,m.role,false,m.path);Object.assign(members.at(-1)!,{length:m.length,curved:m.curved,verticalCurve:m.verticalCurve,normal:m.normal,joints:m.kind==='t'?[m.a,m.b]:undefined});}
   for(const p of circular.panes)panes.push({...p,id:`F${String(panes.length+1).padStart(3,'0')}`});
   if(panes.length>2600)throw Error('السقف والقاعدة ينتجان أكثر من 2600 لوح؛ صغّر الأبعاد أو الارتفاع.');
   warnings.push(`القاعدة الدائرية بزجاج أسطواني رأسي وبروفيلات ${mode==='slope'?'M/T':'M'} حول المحيط؛ نصف القطر والفرد ضمن التصدير. أجناب سلوب الميل المستقيمة وحدها تستخدم إطار 4500.`);
  }else if(generated!.cells[0]?.curve){addCurvedEnds(enclosure,company,generated!.cells[0].curve!,generated!.ownMembers!,add,makePane,members,baseBottom);addSides({...enclosure,sides:enclosure.sides.filter(s=>s!=='left'&&s!=='right')},company,openingPolygon,roof,xGrid,yGrids,members,panes,add,makePane,baseBottom,roofCells);}else addSides(enclosure,company,openingPolygon,roof,xGrid,yGrids,members,panes,add,makePane,baseBottom,roofCells);
  if(project.systemId==='pyramid-steel-grid'&&mode==='pyramid'&&project.cutMode==='equal'){
   const oversize=panes.filter(p=>Math.max(p.width,p.height)>limitLong+1e-7||Math.min(p.width,p.height)>limit+1e-7);
   if(oversize.length){const largest=Math.max(...oversize.map(p=>Math.max(p.width,p.height)));warnings.push(`تنبيه: تقطيعات المرجع للسقف والقاعدة تحتوي ${oversize.length} لوحاً يتجاوز حد الزجاج المختار ${company.limit} × ${company.limitOther??company.limit} سم؛ أكبر بُعد قص ${(largest*100).toFixed(1)} سم. النموذج للتصوّر والمراجعة، والتصنيع يحتاج تغيير الحد المعتمد أو إعادة التقسيم بعد موافقة المستخدم.`);}
  }
  mergeContinuousM(members);
  // The upper M of a sloped side can coincide exactly with the roof-edge M.
  // It is one shared physical member, not a second extrusion laid over it.
  // Keep the roof member and the independent 4500 inner frame.
  if(mode==='slope')removeSharedSideRoofMembers(members);
  trimTransoms(members,face);
  // Cross pieces retain the clear cut between primary runs, but outside a
  // single slope they are fabricated, rendered and billed as mullions.
  if(mode!=='slope')for(const m of members)if(m.kind==='t'){
   m.kind='m';m.connectorCross=true;m.id='M'+String(++memberSerial.m).padStart(3,'0');
   m.role=(m.role??'').replace(/\bT\b/g,'M');
  }
  if(openingType==='circle')warnings.push(`الفتحة الدائرية ممثلة بـ${openingPolygon.length} ضلعاً في نموذج التصنيع؛ أطوال المحيط والزجاج الطرفي تقريبية بسماحية ${curveTolerance(project.curveToleranceMm)} ملم؛ قالب القص يحفظ هذه الهندسة بمقياس 1:1.`);
 }

 for(const m of members)if(m.kind==='m'||m.kind==='t'){if(m.kind==='t'){m.finish='silicone';continue;}const chosen=project.memberFinishes?.[profileFinishKey(m)];if(chosen)m.finish=chosen;else if(!imported)delete m.finish;if(m.finish!==undefined&&!['cap','silicone'].includes(m.finish))throw Error('تشطيب بروفيل CAD غير صالح.');}
 // An asymmetric measured boundary cannot have exactly mirrored perimeter panes.
 const irregularSurvey=Boolean(survey&&['square','rectangle'].includes(openingType)&&!survey.rectangle);
 let roofSymmetry:RoofSymmetry|undefined;
 if(irregularSurvey){try{roofSymmetry=checkRoofSymmetry(panes,openingPolygon,project.cutMode??'equal');}catch{warnings.push('الفتحة غير المنتظمة تمنع التناظر التام عند الأطراف؛ الشبكة موزعة داخل الحدود الفعلية والقطع الطرفية تختلف بالشكل.');}}
 else roofSymmetry=checkRoofSymmetry(panes,openingPolygon,imported?'custom':project.cutMode??'equal');
 const roofPanes=panes.filter(p=>p.group==='roof'),glassX=Math.max(0,...roofPanes.map(p=>p.width)),glassY=Math.max(0,...roofPanes.map(p=>p.height));
 const data={systemMetrics:generated?.systemMetrics,project,company,W,D,run,k,nx,ny,stepX:W/nx,stepY:D/ny,glassX,glassY,members,panes,openingPolygon,openingArea:openingType==='circle'&&!project.cad?Math.PI*W*D/4:area(openingPolygon),sectionPath,sectionPaths:sectionPaths.length?sectionPaths:[sectionPath],imported,roofCount:roofPanes.length,roofFramePolygons:roofCells};
 const importedBottom=imported&&project.glassBaseHeight!==undefined?Math.min(...panes.flatMap(p=>p.polygon.map(v=>v[2])),...members.flatMap(m=>[m.a[2],m.b[2]])):baseBottom;
 const glassBase=glassBaseReport(project,importedBottom,eaves,members,panes,glassBaseOn);
 if(glassBaseOn)warnings.push(`القاعدة الزجاجية حسب الجهات المفعّلة: ${enclosure.sides.map(side=>sideNames[side]).join('، ')||'لا توجد جهات مفعّلة'}. ارتفاعها المدخل عند أدنى حافة؛ يزداد عند الحواف الأعلى لإغلاق السقف. لا يطبق تناظر السقف على زجاج القاعدة.`);
 if(imported&&project.glassBaseHeight!==undefined)warnings.push('القاعدة الزجاجية في نموذج CAD المكتمل تؤخذ من زجاجه وبروفيلاته الأصلية؛ لا تضاف قطع فوق النموذج المستورد.');
 let curb=buildCurb(project,openingPolygon,importedBottom);
 if(directSupport){curb=followRoofCurb(curb,roof,roofCells.flat());warnings.push('لا توجد أجناب زجاجية: يرتكز محيط السقف مباشرةً على الـupstand؛ أعلى الارتكاز يتبع مناسيب السقف وأسفله مستوٍ. تفاصيل التثبيت والعزل والقطاعات تعتمد في الموقع.');}
 return {...summarize(data,warnings,curb,glassBaseOn),curb,glassBase,roofSymmetry};
}

function addRoofMembers(cells:V3[][],mode:HeightMode,shape:PaneShape,add:AddMember,members:Member[]){
 type Edge={start:number;end:number;origin:V3;unit:V3;normal:V3};
 const lines=new Map<string,Edge[]>();
 for(const cell of cells){const normal=localPlane(cell).normal;for(let i=0;i<cell.length;i++){
  const a=cell[i],b=cell[(i+1)%cell.length],len=distance(a,b);if(len<1e-7)continue;
  let unit=b.map((v,j)=>(v-a[j])/len) as V3;if(unit.find(v=>Math.abs(v)>1e-7)!<0)unit=unit.map(v=>-v) as V3;
  const start=a.reduce((s,v,j)=>s+v*unit[j],0),end=b.reduce((s,v,j)=>s+v*unit[j],0),origin=a.map((v,j)=>v-start*unit[j]) as V3,key=[...unit,...origin].map(v=>+v.toFixed(6)).join(',');
  const batch=lines.get(key)??[];batch.push({start:Math.min(start,end),end:Math.max(start,end),origin,unit,normal:normal[2]<0?normal.map(v=>-v) as V3:normal});lines.set(key,batch);
 }}
 // One longitudinal direction per planar face. The other families stop at it as T.
 // Otherwise two complete diagonal M families would pass through one another.
 const planeKey=(n:V3)=>n.map(v=>+v.toFixed(6)).join(','),directions=new Map<string,V3>();
 for(const batch of lines.values())for(const e of batch){
  const key=planeKey(e.normal),current=directions.get(key),score=Math.abs(e.unit[mode==='slope'?1:2]),prior=current?Math.abs(current[mode==='slope'?1:2]):-1;
  if(score>prior+1e-7||Math.abs(score-prior)<1e-7&&current&&e.unit.join(',')>current.join(','))directions.set(key,e.unit);
 }
 for(const batch of lines.values()){
  const points=[...new Set(batch.flatMap(e=>[+e.start.toFixed(8),+e.end.toFixed(8)]))].sort((a,b)=>a-b),{origin,unit}=batch[0];
  for(let j=0;j<points.length-1;j++){const lo=points[j],hi=points[j+1],mid=(lo+hi)/2,owners=batch.filter(e=>mid>e.start-1e-7&&mid<e.end+1e-7);if(!owners.length||hi-lo<1e-7)continue;
   const a=origin.map((v,i)=>v+lo*unit[i]) as V3,b=origin.map((v,i)=>v+hi*unit[i]) as V3;
   const crease=new Set(owners.map(e=>planeKey(e.normal))).size>1;
   const longitudinal=owners.some(e=>{const direction=directions.get(planeKey(e.normal))!;return Math.abs(unit.reduce((s,v,i)=>s+v*direction[i],0))>1-1e-8;});
   const crossFold=['barrel','quartervault','radial'].includes(mode)&&crease&&Math.abs(unit[2])<1e-7;
   const kind=crossFold?'t':crease||longitudinal?'m':'t';
   add(kind,a,b,'roof',kind==='m'?'M · متصل حتى تغيير الاتجاه':'T · تقطيع عند M',true);
   const m=members.at(-1)!;const normal=owners.reduce((s,e)=>s.map((v,i)=>v+e.normal[i]) as V3,[0,0,0] as V3),norm=Math.hypot(...normal);m.normal=norm>1e-8?normal.map(v=>v/norm) as V3:[0,0,1];
  }
 }
}

function trimTransoms(members:Member[],face:number){
 const ms=members.filter(m=>m.kind==='m');
 for(const t of members.filter(m=>m.kind==='t'&&!m.path&&!m.joints)){
  const length=t.length,unit=t.b.map((v,i)=>(v-t.a[i])/length) as V3;
  const allowance=(p:V3)=>{
   let trim=0;for(const m of ms){const path=m.path??[m.a,m.b];for(let i=0;i<path.length-1;i++){const a=path[i],b=path[i+1],length=distance(a,b);if(length<1e-9)continue;const u=b.map((v,j)=>(v-a[j])/length) as V3,s=p.reduce((s,v,j)=>s+(v-a[j])*u[j],0);if(s< -1e-6||s>length+1e-6)continue;
    const gap=Math.hypot(...p.map((v,j)=>v-a[j]-s*u[j]));if(gap>1e-6)continue;
    const dot=unit.reduce((s,v,j)=>s+v*u[j],0),sin=Math.sqrt(Math.max(0,1-dot*dot));if(sin>.08)trim=Math.max(trim,face/2/sin);
   }}return trim;
  };
  const start=allowance(t.a),end=allowance(t.b);if(start+end>=length-1e-7){members.splice(members.indexOf(t),1);continue;}
  t.joints=[t.a,t.b];t.a=t.a.map((v,i)=>v+start*unit[i]) as V3;t.b=t.b.map((v,i)=>v-end*unit[i]) as V3;t.length=length-start-end;
  if(start+end>0)t.role=(t.role??'T')+' · قص صافٍ بين وجوه M';
 }
}

function mergeContinuousM(members:Member[]){
 const batches=new Map<string,{m:Member;start:number;end:number;origin:V3;unit:V3}[]>();
 for(const m of members.filter(m=>m.kind==='m'&&m.group==='roof'&&!m.path)){
  let unit=m.b.map((v,i)=>(v-m.a[i])/m.length) as V3;if(unit.find(v=>Math.abs(v)>1e-7)!<0)unit=unit.map(v=>-v) as V3;
  const t=m.a.reduce((s,v,i)=>s+v*unit[i],0),origin=m.a.map((v,i)=>v-t*unit[i]) as V3,end=m.b.reduce((s,v,i)=>s+v*unit[i],0),key=[...unit,...origin].map(v=>+v.toFixed(6)).join(',');
  const list=batches.get(key)??[];list.push({m,start:Math.min(t,end),end:Math.max(t,end),origin,unit});batches.set(key,list);
 }
 for(const list of batches.values()){list.sort((a,b)=>a.start-b.start);let active=list[0];for(const next of list.slice(1)){if(next.start<=active.end+1e-7){active.end=Math.max(active.end,next.end);active.m.a=active.origin.map((v,i)=>v+active.start*active.unit[i]) as V3;active.m.b=active.origin.map((v,i)=>v+active.end*active.unit[i]) as V3;active.m.length=active.end-active.start;members.splice(members.indexOf(next.m),1);}else active=next;}}
}

function removeSharedSideRoofMembers(members:Member[]){
 const near=(a:V3,b:V3)=>distance(a,b)<1e-6;
 const roof=members.filter(m=>m.kind==='m'&&m.group==='roof'&&!m.curved&&!(m.path&&m.path.length>2));
 for(let i=members.length-1;i>=0;i--){const side=members[i];
  if(side.kind!=='m'||!['left','right'].includes(side.group)||!side.role?.startsWith('الإطار الخارجي · علوي')||side.curved||side.path&&side.path.length>2)continue;
  if(roof.some(m=>near(m.a,side.a)&&near(m.b,side.b)||near(m.a,side.b)&&near(m.b,side.a)))members.splice(i,1);
 }
}

type AddMember=(kind:Member['kind'],a:V3,b:V3,group?:Member['group'],role?:string,dedup?:boolean,path?:V3[])=>void;
type MakePane=(poly:V3[],group:Pane['group'],max?:number,shape?:string,note?:string,depth?:number,ready?:boolean,profileFace?:number)=>void;
function addSides(project:Project,company:Company,boundary:V2[],roof:(p:V2)=>V3,xs:number[],ys:number[][],members:Member[],panes:Pane[],add:AddMember,makePane:MakePane,baseZ=0,roofCells:V3[][]=[]){
 const face=company.face/100,limit=Math.min(company.limit,company.limitOther??company.limit)/100,limitLong=Math.max(company.limit,company.limitOther??company.limit)/100,gap=(company.face-company.bite)/100,W=Math.max(...boundary.map(v=>v[0])),D=Math.max(...boundary.map(v=>v[1]));
 const rectangle=boundary.length===4&&boundary.every(v=>(Math.abs(v[0])<1e-7||Math.abs(v[0]-W)<1e-7)&&(Math.abs(v[1])<1e-7||Math.abs(v[1]-D)<1e-7));
 const edges:{side:Side;points:V2[]}[]=[];
 if(rectangle){
  const vertices=[...members.filter(m=>m.group==='roof').flatMap(m=>m.joints??[m.a,m.b]),...roofCells.flat()];
  const axis=(coordinate:0|1,fixed:number,span:number)=>project.systemId==='pyramid-steel-grid'&&project.heightMode==='pyramid'&&project.cutMode==='equal'?Array.from({length:7},(_,i)=>span*i/6):[...new Set([0,span,...vertices.filter(p=>Math.abs(p[coordinate]-fixed)<1e-6).map(p=>+p[1-coordinate].toFixed(8))])].sort((a,b)=>a-b);
  edges.push({side:'left',points:axis(0,0,D).map(y=>[0,y])},{side:'right',points:axis(0,W,D).map(y=>[W,y])},{side:'low',points:axis(1,0,W).map(x=>[x,0])},{side:'high',points:axis(1,D,W).map(x=>[x,D])});
 }else for(let i=0;i<boundary.length;i++){const a=boundary[i],b=boundary[(i+1)%boundary.length],cx=(a[0]+b[0])/2-W/2,cy=(a[1]+b[1])/2-D/2,side:Side=Math.abs(cx/W)>Math.abs(cy/D)?cx<0?'left':'right':cy<0?'low':'high';let points=[a,b];
   {
    // Split each irregular edge at actual roof-member endpoints, keeping
    // facade and side posts aligned to the roof rather than only at corners.
    const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;
    const stations=[0,1];for(const v of [...members.filter(m=>m.group==='roof').flatMap(m=>m.joints??[m.a,m.b]),...roofCells.flat()]){
     const t=((v[0]-a[0])*dx+(v[1]-a[1])*dy)/den;
     if(t>1e-7&&t<1-1e-7&&Math.hypot(a[0]+t*dx-v[0],a[1]+t*dy-v[1])<1e-6)stations.push(t);
    }
    points=stations.sort((u,v)=>u-v).filter((u,i,arr)=>!i||u-arr[i-1]>1e-7).map(t=>[a[0]+dx*t,a[1]+dy*t] as V2);
   }
   edges.push({side,points});}
 for(const {side,points} of edges){if(!project.sides.includes(side))continue;const first=points[0],last=points.at(-1)!,span=Math.hypot(last[0]-first[0],last[1]-first[1]),dir:V2=[(last[0]-first[0])/span,(last[1]-first[1])/span];if(span<1e-8)continue;
  const memberStart=members.length;
  const outward:V3=rectangle?(side==='left'?[-1,0,0]:side==='right'?[1,0,0]:side==='low'?[0,-1,0]:[0,1,0]):[dir[1],-dir[0],0];
  const map=([u,v]:V2):V3=>[first[0]+u*dir[0],first[1]+u*dir[1],v+baseZ],heights=points.map(p=>roof(p)[2]-baseZ),maxHeight=Math.max(...heights);
  const us=points.map(p=>Math.hypot(p[0]-first[0],p[1]-first[1]));
  const height=(u:number)=>{const i=Math.min(us.length-2,Math.max(0,us.findIndex((v,j)=>j>0&&v>=u)-1));return heights[i]+(heights[i+1]-heights[i])*(u-us[i])/(us[i+1]-us[i]);};
  const h0=height(0),h1=height(span),rows=project.systemId==='pyramid-steel-grid'&&project.heightMode==='pyramid'&&project.cutMode==='equal'?1:Math.max(1,Math.ceil(maxHeight/(limit+gap)-1e-10)),dh=maxHeight/rows;
  if(sideUsesFix(project,side)){
   // Only sloping roofs use the outer M/T frame plus an inner 4500 side grid.
   add('m',map([0,0]),map([span,0]),side,'الإطار الخارجي · سفلي');
   const topStart=members.length;for(let i=0;i<us.length-1;i++)add('m',map([us[i],heights[i]]),map([us[i+1],heights[i+1]]),side,'الإطار الخارجي · علوي');
   // Collinear upper segments form one full sloping M cut.
   const tops=members.slice(topStart).filter(m=>m.group===side&&m.role==='الإطار الخارجي · علوي');if(tops.length>1&&tops.every(m=>Math.abs((m.b[2]-m.a[2])/Math.hypot(m.b[0]-m.a[0],m.b[1]-m.a[1])-(h1-h0)/span)<1e-8)){for(const m of tops){const index=members.indexOf(m);members.splice(index,1);}add('m',map([0,h0]),map([span,h1]),side,'الإطار الخارجي · علوي كامل');}
   add('t',map([0,0]),map([0,h0]),side,'الإطار الخارجي · طرف أول',true);add('t',map([span,0]),map([span,h1]),side,'الإطار الخارجي · طرف ثانٍ',true);
   const outer:V2[]=[[0,0],[span,0],...us.map((u,i)=>[u,heights[i]] as V2).reverse()];
   const fixFace=sideFixFace(project,company.face,company.bite)/100,inner=insetPolygon(outer,(face+fixFace)/2);if(inner.length<3)throw Error('ارتفاع الجنب لا يستوعب فريم 4500 داخلياً بعد خصم الفريم الخارجي. عدّل ارتفاع الجنب أو عرض البروفيل.');
   for(let i=0;i<inner.length;i++)add('fix',map(inner[i]),map(inner[(i+1)%inner.length]),side,'الإطار الداخلي 4500',true);
   for(let i=1;i<us.length-1;i++){const u=us[i],ints=verticalIntervals(inner,u);for(const [a,b] of ints)add('fix',map([u,a]),map([u,b]),side,'قائم داخلي 4500',true);}
   for(let r=1;r<rows;r++){const v=r*dh,q=clip(clip(inner,0,1,v-1e-7),0,-1,-v-1e-7);if(q.length>=3)add('fix',map([Math.min(...q.map(p=>p[0])),v]),map([Math.max(...q.map(p=>p[0])),v]),side,'أفقي داخلي 4500',true);}
   for(let i=0;i<us.length-1;i++)for(let r=0;r<rows;r++){const cell:V2[]=[[us[i],r*dh],[us[i+1],r*dh],[us[i+1],(r+1)*dh],[us[i],(r+1)*dh]],q=clipConvex(cell,inner);if(q.length>=3&&area(q)>1e-8)makePane(q.map(map),side,limitLong,`${q.length} أضلاع`,'زجاج الجنب داخل فريم 4500 المحاط بالفريم الخارجي',0,false,fixFace);}
   for(const m of members.slice(memberStart))if(m.kind==='fix')m.faceWidth=fixFace;
  }else{
   for(let i=0;i<us.length;i++)add('m',map([us[i],0]),map([us[i],heights[i]]),side,'قائم الواجهة',true);
   for(let i=0;i<us.length-1;i++){add('t',map([us[i],0]),map([us[i+1],0]),side,'أفقي سفلي للواجهة');const a=map([us[i],heights[i]]),b=map([us[i+1],heights[i+1]]);if(!members.some(m=>m.kind==='t'&&m.group==='roof'&&memberKey((m.joints??[m.a,m.b])[0],(m.joints??[m.a,m.b])[1])===memberKey(a,b)))add('t',a,b,side,'أفقي علوي للواجهة',true);}
   for(let r=1;r<rows;r++)for(let i=0;i<us.length-1;i++)if(r*dh<Math.min(heights[i],heights[i+1]))add('t',map([us[i],r*dh]),map([us[i+1],r*dh]),side,'أفقي وسط الواجهة');
   for(let i=0;i<us.length-1;i++)for(let r=0;r<rows;r++){const a=us[i],b=us[i+1],q=clip(clip([[a,0],[b,0],[b,heights[i+1]],[a,heights[i]]],0,1,r*dh),0,-1,-(r+1)*dh);if(q.length>=3&&area(q)>1e-8)makePane(q.map(map),side,limitLong,`${q.length} أضلاع`);}
  }
  for(const m of members.slice(memberStart))m.normal=outward;
 }
 void panes;
}

function addCurvedEnds(project:Project,company:Company,cell:Cylinder,roofMembers:Member[],add:AddMember,makePane:MakePane,members:Member[],baseZ=0){
 const ref=roofMembers.find(m=>m.curve)?.curve;if(!ref)return;const c=ref,D=curvePoint(c,0,c.theta1)[1],cap=(Math.min(company.limit,company.limitOther??company.limit)+company.face-company.bite)/100,n=Math.max(1,Math.ceil(D/cap)),us=Array.from({length:n+1},(_,i)=>D*i/n),maxHeight=c.centerZ+c.radius-baseZ,rows=Math.max(1,Math.ceil(maxHeight/cap)),dh=maxHeight/rows,count=arcSegments(c.radius,c.theta1-c.theta0,c.sampling),arc=Array.from({length:count+1},(_,i)=>curvePoint(c,0,c.theta0+(c.theta1-c.theta0)*i/count)),outline:V2[]=cleanPolygon([[0,0],[D,0],...arc.toReversed().map(p=>[p[1],p[2]-baseZ] as V2)]),height=(y:number)=>c.centerZ-baseZ+Math.sqrt(Math.max(0,c.radius*c.radius-(y-c.centerY)**2));
 for(const side of ['left','right'] as const){if(!project.sides.includes(side))continue;const x=side==='left'?0:Math.max(...roofMembers.map(m=>m.b[0])),map=([y,z]:V2):V3=>[x,y,z+baseZ],start=members.length;
  const path=arc.map(p=>[x,p[1],p[2]] as V3);add('m',path[0],path.at(-1)!,side,'رأس واجهة منحني متصل',false,path);const top=members.at(-1)!;top.curved=true;top.length=c.radius*(c.theta1-c.theta0);
  for(const y of us)add('m',map([y,0]),map([y,height(y)]),side,'قائم واجهة القبو');
  for(let i=0;i<us.length-1;i++)add('t',map([us[i],0]),map([us[i+1],0]),side,'أفقي قاعدة واجهة القبو');
  for(let r=1;r<rows;r++){const z=r*dh;for(const [lo,hi]of verticalIntervals(outline.map(([y,z])=>[z,y]),z))for(let i=0;i<us.length-1;i++){const a=Math.max(lo,us[i]),b=Math.min(hi,us[i+1]);if(b>a+1e-7)add('t',map([a,z]),map([b,z]),side,'أفقي واجهة القبو');}}
  for(let i=0;i<us.length-1;i++)for(let r=0;r<rows;r++){const q=clipConvex([[us[i],r*dh],[us[i+1],r*dh],[us[i+1],(r+1)*dh],[us[i],(r+1)*dh]],outline);if(q.length>=3&&area(q)>1e-8)makePane(q.map(map),side,Math.min(company.limit,company.limitOther??company.limit)/100,'زجاج واجهة مسطح بحافة قوسية');}
  for(const m of members.slice(start))m.normal=[side==='left'?-1:1,0,0];
 }
}

type DesignBase=Pick<Design,'systemMetrics'|'project'|'company'|'W'|'D'|'run'|'k'|'nx'|'ny'|'stepX'|'stepY'|'glassX'|'glassY'|'members'|'panes'|'openingPolygon'|'openingArea'|'sectionPath'|'sectionPaths'|'imported'|'roofCount'|'roofFramePolygons'>;
function summarize(data:DesignBase,warnings:string[],curb:Curb,glassBaseOn=false):Omit<Design,'curb'>{
 const {company,project,members,panes,D}=data,sum=(kind:Member['kind'],groups?:Member['group'][])=>members.filter(m=>m.kind===kind&&(!groups||groups.includes(m.group))).reduce((s,m)=>s+m.length,0);
 const mLength=sum('m'),tLength=sum('t'),fixFrame=sum('fix'),frame=mLength+tLength+sum('edge'),roofMLength=sum('m',['roof']),facadeMLength=sum('m',['low','high']),sideMLength=sum('m',['left','right']),roofTLength=sum('t',['roof']),facadeTLength=sum('t',['low','high']),sideTLength=sum('t',['left','right']);
 const stock=(kind:Member['kind'],rod:number,threshold:number)=>planStock(members.filter(m=>m.kind===kind).map(m=>m.length),rod,threshold);
 const mStock=stock('m',6,.35),tStock=stock('t',6.3,.70),fixStock=stock('fix',6,0);
 const fixSides=new Set(members.filter(m=>m.kind==='fix'&&(m.group==='left'||m.group==='right')).map(m=>m.group));
 const roofPanes=panes.filter(p=>p.group==='roof'),sidePanes=panes.filter(p=>p.group==='left'||p.group==='right'),facadePanes=panes.filter(p=>p.group==='low'||p.group==='high'),fixPanes=sidePanes.filter(p=>fixSides.has(p.group)),cwSides=sidePanes.filter(p=>!fixSides.has(p.group)),psum=(p:Pane[])=>p.reduce((s,p)=>s+p.area,0),roofArea=psum(roofPanes),sideArea=psum(sidePanes),facadeArea=psum(facadePanes),fixArea=sideArea+facadeArea,area=roofArea+fixArea,cwPerim=[...roofPanes,...facadePanes,...cwSides].reduce((s,p)=>s+p.perimeter,0),fixPerim=fixPanes.reduce((s,p)=>s+p.perimeter,0);
 const boundary=data.openingPolygon,enabledSides=selectedEnclosureSides(project);
 const onBoundary=(p:V3)=>boundary.some((a,i)=>{const b=boundary[(i+1)%boundary.length],dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy,t=((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l;return t>=-1e-7&&t<=1+1e-7&&Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)<1e-6});
 // Count distinct foot points of vertical facade members, not every roof-edge joint.
 // The curb top is the modeled support level, including raised glazed bases.
 const facadePosts=members.filter(m=>m.group!=='roof'&&enabledSides.includes(m.group)&&(m.kind==='m'||m.kind==='t')&&Math.hypot(m.a[0]-m.b[0],m.a[1]-m.b[1])<1e-6&&Math.abs(m.a[2]-m.b[2])>1e-7);
 const supportZ=data.imported&&facadePosts.length?Math.min(...facadePosts.map(m=>Math.min(m.a[2],m.b[2]))):curb.top;
 const footPoints=new Set<string>();
 for(const m of facadePosts){
  const p=m.a[2]<m.b[2]?m.a:m.b;
  const facade=m.group==='low'||m.group==='high';
  // At a shared corner the upright can be assigned to the neighboring side.
  const shared=panes.some(q=>(q.group==='low'||q.group==='high')&&enabledSides.includes(q.group)&&(q.framePolygon??[]).some(v=>Math.hypot(v[0]-p[0],v[1]-p[1],v[2]-p[2])<1e-6));
  if((facade||shared)&&Math.abs(p[2]-supportZ)<1e-5)footPoints.add(p.map(v=>v.toFixed(6)).join(','));
 }
 // A zero-height facade has no upright; count primary roof members that
 // actually terminate at ground along the enabled low/high facade edges.
 if(!data.imported)for(const m of members.filter(m=>m.kind==='m'&&m.group==='roof'))for(const p of m.joints??[m.a,m.b]){
  if(!onBoundary(p)||(!curb.followsRoof&&Math.abs(p[2]-supportZ)>1e-6))continue;
  if(((curb.followsRoof||enabledSides.includes('low'))&&Math.abs(p[1])<1e-6)||((curb.followsRoof||enabledSides.includes('high'))&&Math.abs(p[1]-D)<1e-6))footPoints.add(p.map(v=>v.toFixed(6)).join(','));
 }
 const floorBrackets=footPoints.size,wallBrackets=0,brackets=floorBrackets,cap=mLength,transomCount=members.filter(m=>m.kind==='t').length;
 if(data.imported)warnings.push('نقاط البراكيت في CAD تقديرية عند أسفل قوائم الواجهتين؛ راجع مناسيب التثبيت وتصنيف الطبقات في الموقع.');
 // For an imported model the original cross-member role is not encoded in
 // standard M layers; approximate it from horizontal runs and their contacts.
 const importedCross=data.imported&&(project.heightMode??'slope')!=='slope'?members.filter(m=>{
  if(m.kind!=='m'||Math.abs(m.a[2]-m.b[2])>1e-5||m.curve||m.verticalCurve)return false;
  const at=(p:V3)=>members.some(n=>{
   if(n===m||n.kind!=='m')return false;
   const path=n.path??n.joints??[n.a,n.b];
   return path.slice(1).some((b,i)=>{
    const a=path[i],v=b.map((x,j)=>x-a[j]),len2=v.reduce((s,x)=>s+x*x,0);if(len2<1e-12)return false;
    const t=Math.max(0,Math.min(1,p.reduce((s,x,j)=>s+(x-a[j])*v[j],0)/len2));
    return Math.hypot(...p.map((x,j)=>x-a[j]-t*v[j]))<=company.face/200+1e-4;
   });
  });
  return at(m.a)&&at(m.b);
 }):[];
 const crossCount=data.imported?importedCross.length:members.filter(m=>m.kind==='m'&&m.connectorCross).length;
 const connections=(transomCount+crossCount)*2;
 if(data.imported&&(project.heightMode??'slope')!=='slope')warnings.push('عدد وصلات المقاطع M الأفقية في CAD تقديري: لا تحدد طبقة M اتجاه القطعة ووصلاتها بشكل كافٍ؛ راجع العدد يدوياً قبل اعتماد التسعير.');
 const screws=project.screwCount??null;
 const perimeterSegments:[V3,V3][]=[],curveCorrection:number[]=[],correctedCurves=new Set<Member>();
 if(company.perimeterSealant!==false)for(const m of members.filter(m=>m.group==='roof')){const path=m.path??m.joints??[m.a,m.b];let covered=0;for(let i=0;i<path.length-1;i++){const a=path[i],b=path[i+1],mid=a.map((v,j)=>(v+b[j])/2) as V3;if(onBoundary(a)&&onBoundary(b)&&onBoundary(mid)){perimeterSegments.push([a,b]);covered+=distance(a,b);}}if(m.curve&&covered>0){curveCorrection.push(m.length-covered);correctedCurves.add(m);}}
 const siliconeMembers=members.filter(m=>(m.kind==='m'||m.kind==='t')&&m.finish==='silicone'),siliconeSegments:[V3,V3][]=siliconeMembers.flatMap(m=>{const path=m.path??[m.a,m.b];return path.slice(1).map((b,i)=>[path[i],b] as [V3,V3]);}),siliconeLength=siliconeMembers.reduce((s,m)=>s+m.length,0),capLength=members.filter(m=>m.kind==='m'&&m.finish!=='silicone').reduce((s,m)=>s+m.length,0);
 for(const m of siliconeMembers)if((m.curve||m.verticalCurve)&&!correctedCurves.has(m)){const path=m.path??[m.a,m.b];curveCorrection.push(m.length-path.slice(1).reduce((s,b,i)=>s+distance(path[i],b),0));}
 const sealant=segmentUnionLength([...perimeterSegments,...siliconeSegments])+curveCorrection.reduce((s,v)=>s+v,0);
 const rows:Quantity[]=[
  {id:'connector',label:'Connector',ar:'الوصلات',unit:'pcs',value:connections,basis:`قطع T: ${transomCount}، وقطع M العرضية: ${crossCount}؛ مجموع القطع × 2 وصلة = ${connections} قطعة Connector. التسعير لكل قطعة.`,provisional:data.imported&&(project.heightMode??'slope')!=='slope'},
  {id:'mullion',label:'Mullion',ar:'M · السقف والواجهتان والأجناب',unit:'m',value:mLength,stock:mStock,basis:`السقف ${fmt(roofMLength,3)} م + قوائم الواجهتين ${fmt(facadeMLength,3)} م + مقاطع M للأجناب ${fmt(sideMLength,3)} م. روطة 6م؛ ويست أقل من 35سم تُحسب كاملة؛ كل روطة منفردة.`,provisional:false},
  {id:'transom',label:'Transom',ar:'T · السقف والواجهتان والأجناب',unit:'m',value:tLength,stock:tStock,basis:`السقف ${fmt(roofTLength,3)} م + أفقيات الواجهتين ${fmt(facadeTLength,3)} م + مقاطع T للأجناب ${fmt(sideTLength,3)} م. روطة 6.3م؛ ويست أقل من 70سم تُحسب كاملة. T محسوب بطول القص الصافي بين وجوه M بعرض ${company.face}سم، وحافة السقف المشتركة مع الواجهة تُحسب مرة واحدة.`,provisional:false},
  {id:'fix',label:'FIX 4500',ar:'4500 بين فريم السكايلايت والزجاج · أجناب السلوب فقط',unit:'m',value:fixFrame,stock:fixStock,basis:'إطار تثبيت الزجاج داخل فريم M/T لأجناب سلوب الميل فقط. عند الحافة العلوية: بروفيل السكايلايت ثم 4500 أسفله ثم الزجاج. لا يحل 4500 محل الفريم الخارجي، ويحسب بالمتر بصورة مستقلة. روطة 6م؛ لم يحدد حد تجاهل الويست لهذا المقطع، لذلك يظهر المتبقي الفعلي لكل روطة.',provisional:false},
  {id:'cap',label:'Pressure Plate / Cap',ar:'طقم البرشر والتشطيب M',unit:'m',value:cap,basis:`البرشر ${fmt(cap,3)}م لمقاطع M فقط؛ الكب الفعلي ${fmt(capLength,3)}م؛ مقاطع T بتشطيب سليكون فقط وتُحسب ضمن بند السليكون.`,provisional:true},
  {id:'cwGasket',label:'Curtain Wall Gasket',ar:'جلدة الكرتن وول',unit:'m',value:cwPerim*company.gasketRuns,basis:`محيط زجاج السقف والواجهتين والأجناب ذات شبكة ${(project.heightMode??'slope')==='slope'?'M/T':'M'} × ${company.gasketRuns} مسار.${fixFrame>0?' زجاج 4500 مستثنى.':''}`,provisional:true},
  {id:'fixGasket',label:'Gasket 4500',ar:'جلدة الفكس لأجناب سلوب الميل فقط',unit:'m',value:fixPerim*company.fixGasketRuns,basis:`محيط زجاج أجناب سلوب الميل داخل 4500 × ${company.fixGasketRuns} مسار.`,provisional:true},
  {id:'pressureGasket',label:'Pressure Plate / Gasket',ar:'جلدة ضاغط الزجاج',unit:'m',value:cap*company.pressureRuns,basis:`طول الضاغط × ${company.pressureRuns} مسار.`,provisional:true},
  {id:'glassRoof',label:'Glass — Roof',ar:'مساحة زجاج السقف',unit:'m²',value:roofArea,basis:`${roofPanes.length} لوح؛ مجموع مساحة مضلعات القص.`,provisional:false},
  {id:'glassSides',label:'Glass — Right + Left',ar:glassBaseOn?'زجاج القاعدة · اليمين + اليسار':'مساحة زجاج اليمين + اليسار',unit:'m²',value:sideArea,basis:`${sidePanes.length} لوح؛ ${fixPanes.length>0?`${fixPanes.length} داخل إطار 4500؛ `:''}${cwSides.length} داخل شبكة ${(project.heightMode??'slope')==='slope'?'M/T':'M'}؛ مجموع مساحة مضلعات القص.`,provisional:false},
  {id:'glassFacades',label:'Glass — Low + High',ar:glassBaseOn?'زجاج القاعدة · المنخفضة + المرتفعة':'مساحة زجاج المنخفضة + المرتفعة',unit:'m²',value:facadeArea,basis:`${facadePanes.length} لوح؛ مجموع مساحة مضلعات القص.`,provisional:false},
  {id:'brackets',label:'Brackets',ar:'براكيت تثبيت أرضي · الواجهتان',unit:'pcs',value:brackets,basis:`${footPoints.size} نقطة تثبيت أرضية في الواجهتين المفعّلتين × براكيت واحد لكل نقطة = ${brackets} قطعة. تُحسب نقطة الركن المشتركة مرة واحدة؛ لا تُضاف نقاط الأجناب أو الحائط، ولا تتضاعف الكمية بسبب إعداد محفوظ أو هدر.`,provisional:true},
  {id:'sealant',label:'Silicon & Sealant',ar:'سليكون وعزل محيط السقف',unit:'m',value:sealant,basis:`${company.perimeterSealant===false?'عزل المحيط غير مفعّل.':'عزل محيط السقف مع احتساب كل جزء مرة واحدة.'} يضاف تشطيب جميع مقاطع T ومقاطع M المختارة SILICONE (${fmt(siliconeLength,3)}م) دون تكرار الجزء المتطابق مع المحيط. الكمية بالمتر الطولي؛ لا تشمل عبوات أو مقطع فاصل مفترض.`,provisional:true},
  {id:'screws',label:'Screws',ar:'البراغي',unit:'pcs',value:screws,basis:'عدد يدوي يدخله المستخدم لهذا المشروع؛ لا تضاف نسبة هدر إلى العدد المدخل.',provisional:false},
  {id:'other',label:'Other',ar:'إضافات — مبلغ مقطوع',unit:'USD',value:null,basis:'يضاف مرة واحدة عند التسعير.',provisional:true},
  {id:'steel',label:'Steel reinforcement',ar:'التدعيم الحديدي',unit:'USD',value:null,basis:'مبلغ يدوي بعد اعتماد المقطع.',provisional:true},
 ...curbQuantities(curb),
 ];
 if(panes.some(p=>Math.max(p.width,p.height)>Math.min(p.limit??Infinity,Math.max(company.limit,company.limitOther??company.limit)/100)+1e-7||Math.min(p.width,p.height)>Math.min(company.limit,company.limitOther??company.limit)/100+1e-7))warnings.push('يوجد زجاج يتجاوز الحد المعتمد؛ راجع قائمة القص قبل التنفيذ.');
 if(mStock.patterns.some(p=>!p.fits)||tStock.patterns.some(p=>!p.fits)||fixStock.patterns.some(p=>!p.fits))warnings.push('بعض البروفيلات أطول من الروطة المعتمدة. تظهر كقطع لا تستوعبها الروطة؛ يلزم مقطع أطول أو وصلة معتمدة.');
 warnings.push(`قص الزجاج المولّد = البعد الصافي + ${company.bite}سم لكل بُعد كامل؛ الحد يطبق بعد الزيادة.${fixFrame>0?' إطار 4500 داخل محيط الفريم الخارجي وعلى مستوى الجنب نفسه؛ خصم الزجاج حسب عرض وجه 4500 المستقل.':''}`);
 if(panes.some(p=>p.curve||p.verticalCurve))warnings.push('الزجاج الأسطواني والمقاطع المنحنية طلب تصنيع خاص: المساحات والأطوال على القوس؛ الفرد الهندسي لا يحدد سماكة الزجاج أو سماحات عملية الثني بالمصنع.');
 warnings.push('عمق المقطع توضيحي. اعتماد المقطع والزجاج والتصريف والتثبيت مرتبط بنظام الشركة والأحمال قبل التصنيع.');
 return {...data,rows:rows.filter(r=>fixFrame>0||!['fix','fixGasket'].includes(r.id)),area,roofArea,sideArea,facadeArea,fixArea,mLength,tLength,roofMLength,facadeMLength,sideMLength,roofTLength,facadeTLength,sideTLength,floorBrackets,wallBrackets,frame,fixFrame,slope:(project.high-project.low)/100/D*100,warnings:[...new Set(warnings)],connections,brackets};
}
