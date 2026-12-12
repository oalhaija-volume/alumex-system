import {glassBaseHeight} from './glass-base';
import {resolveOpening} from './opening';
import {centroid} from './geometry';
import {arcSegments,curveTolerance} from './curves';
import type {Project,HeightMode,Opening} from './skylight';
export type SystemPreset={id:string;name:string;english:string;icon:string;mode:HeightMode;opening?:Opening;polygonCount?:number;low:number;rise:number;pitch?:number;sides:Project['sides'];note:string;curved?:boolean};
export const skylightSystems:SystemPreset[]=[
 {id:'continuous-eave',name:'سلوب بموليون مستمر إلى الواجهة المنخفضة',english:'Continuous Eave Mullion',icon:'slope-lantern',mode:'slope',opening:'rectangle',low:35,rise:25,sides:['left','right','low','high'],note:'نموذج 596 × 357 سم، بارتفاع 35 / 60 سم. قوائم الواجهة المنخفضة على محاور M السقف. عدد الفتحات حسب حد قص الزجاج.'},
 {id:'slope-lantern',name:'سلوب منخفض بقاعدة زجاجية',english:'Low-Pitch Glazed Lantern',icon:'slope-lantern',mode:'slope',opening:'rectangle',low:0,rise:0,pitch:5,sides:['left','right','low','high'],note:'حسب النموذج الأول: سقف بميل واحد وشبكة مستطيلة، زجاج محيطي رأسي وإطار ارتكاز أسفله. ميل أولي 5° قابل للتعديل.'},
 {id:'pyramid-lantern',name:'هرمي منخفض بقاعدة زجاجية',english:'Four-Sided Pyramid Lantern',icon:'pyramid-lantern',mode:'pyramid',opening:'rectangle',low:0,rise:0,pitch:15,sides:['left','right','low','high'],note:'حسب النموذج الثاني: أربعة أوجه مستوية تلتقي بقمة، فوق زجاج محيطي وإطار ارتكاز. ميل الوجه المرجعي أولياً 15° قابل للتعديل.'},
 {id:'single',name:'ميل مفرد',english:'Single Slope',icon:'slope',mode:'slope',low:0,rise:30,sides:['left','right','high'],note:'سطح واحد مائل فوق قاعدة محيطية.'},
 {id:'lean-to',name:'متصل بجدار',english:'Lean-to',icon:'lean-to',mode:'slope',low:0,rise:80,sides:['left','right'],note:'الجهة المرتفعة ملاصقة للجدار؛ موضع فلاشينغ الجدار ظاهر في المقطع.'},
 {id:'gable',name:'جملوني بنهايات مثلثة',english:'Gable Ridge',icon:'gable',mode:'gable',low:0,rise:80,sides:['left','right'],note:'سطحان مائلان يلتقيان عند خط قمة؛ نهايتان مثلثتان.'},
 {id:'hip',name:'أربعة ميول وخط قمة',english:'Hip Ridge',icon:'hipridge',mode:'hipridge',low:0,rise:80,sides:[],note:'وجهان شبه منحرفين ونهايتان مثلثتان؛ طول خط القمة قابل للتعديل.'},
 {id:'pyramid-steel-grid',name:'هرمي شبكي بهيكل حديدي',english:'Steel-Frame Grid Pyramid',icon:'pyramid-steel-grid',mode:'pyramid',opening:'square',low:50,rise:200,sides:['left','right','low','high'],note:'نموذج مرجعي 790 × 790 سم؛ ارتفاع القاعدة الزجاجية 50 سم وارتفاع الهرم فوقها 200 سم. خطوط حمراء تخطيطية للهيكل الحديدي؛ قطاعه وتسعيره يحتاجان اعتماداً.'},
 {id:'pyramid',name:'هرمي',english:'Pyramid',icon:'pyramid',mode:'pyramid',low:0,rise:100,sides:[],note:'ميول من جميع الأضلاع تلتقي عند نقطة قمة.'},
 {id:'octagon',name:'هرمي مثمّن',english:'Octagonal Pyramid',icon:'octagon',mode:'pyramid',opening:'polygon',polygonCount:8,low:0,rise:100,sides:[],note:'قاعدة ثمانية فعلية وزوايا محسوبة؛ يمكن ضبط ميل الوجه إلى 45°.'},
 {id:'radial',name:'قبة شعاعية مضلّعة',english:'Radial Polydome',icon:'radial',mode:'radial',opening:'polygon',polygonCount:16,low:0,rise:120,sides:[],note:'أضلاع شعاعية وحلقات أفقية؛ كل لوح على وجه مسطح.'},
 {id:'dome',name:'قبة بأوجه متعددة',english:'Faceted Dome',icon:'dome',mode:'dome',opening:'circle',low:0,rise:80,sides:[],note:'أوجه مسطحة متصلة وفق شكل الفتحة والتقطيع.'},
 {id:'barrel',name:'قبو طولي مضلّع',english:'Segmented Barrel Vault',icon:'barrel',mode:'barrel',low:0,rise:80,sides:['left','right'],note:'قطاع قوسي منفذ بقطع ألمنيوم وزجاج مسطحة.'},
 {id:'barrel-curved',name:'قبو طولي منحني',english:'Curved Barrel Vault',icon:'barrel',mode:'barrel',low:0,rise:80,sides:['left','right'],curved:true,note:'قوس مستمر وزجاج أسطواني منحني؛ المساحة من طول القوس وملفات الفرد موسومة بوضوح.'},
 {id:'quarter',name:'قبو جانبي مضلّع',english:'Segmented Quarter Vault',icon:'quartervault',mode:'quartervault',low:0,rise:100,sides:['left','right','high'],note:'قطاع قوسي يصعد إلى جهة واحدة؛ يصبح ربع دائرة عندما يتساوى الارتفاع مع الامتداد.'},
 {id:'quarter-curved',name:'قبو جانبي منحني',english:'Curved Quarter Vault',icon:'quartervault',mode:'quartervault',low:0,rise:100,sides:['left','right','high'],curved:true,note:'سطح أسطواني منحني متصل بجدار؛ بيانات نصف القطر والقوس ضمن المخرجات.'},
 {id:'greenhouse',name:'غرفة زجاجية',english:'Greenhouse / Solarium',icon:'greenhouse',mode:'gable',low:150,rise:80,sides:['left','right','low','high'],note:'جدران زجاجية رأسية مع سقف جملوني وقاعدة مستقلة.'},
 {id:'shed',name:'واجهة مع سقف مائل',english:'Shed / Storefront',icon:'shed',mode:'slope',low:150,rise:80,sides:['left','right','low','high'],note:'واجهة أمامية وأجناب رأسية وسقف بميل واحد.'},
 {id:'modular',name:'شبكة قبو مستمرة',english:'Continuous Grid Modular',icon:'barrel',mode:'barrel',low:0,rise:50,sides:['left','right'],curved:true,note:'شبكة محاور متكررة على قبو مستمر؛ الأطوال تطابق القوس الفعلي.'},
];
export function applySystem(p:Project,id:string):Project{
 const s=skylightSystems.find(s=>s.id===id);if(!s)throw Error('نظام سكايلايت غير معروف.');
 const polygon=s.opening==='polygon',round=s.opening==='circle',length=polygon||round?Math.min(p.length,p.width):p.length,width=polygon||round?Math.min(p.length,p.width):p.width;
 const rise=s.mode==='barrel'?Math.min(s.rise,width*100*.375):s.mode==='quartervault'?Math.min(s.rise,width*100*.8):s.mode==='radial'?Math.min(s.rise,length*100*.45):s.rise;
 const nextOpening=s.opening??(['circle','triangle','polygon','custom'].includes(p.opening??'')?'rectangle':p.opening??'rectangle');
 const preserveOpening=nextOpening===(p.opening??'rectangle')&&id!=='continuous-eave';
 const next:Project={...p,glassBaseHeight:Math.max(glassBaseHeight(p),s.low),systemId:id,opening:nextOpening,length,width,polygonCount:s.polygonCount,polygonRadius:polygon?length/2:undefined,circleRadius:round?length/2:undefined,openingSides:preserveOpening?p.openingSides:undefined,openingDiagonal:preserveOpening?p.openingDiagonal:undefined,openingSurvey:preserveOpening?p.openingSurvey:undefined,heightMode:s.mode,low:s.low,high:s.low+rise,sides:s.sides,fall:'width',cutMode:'equal',paneShape:'rectangle',vaultGlazing:s.curved?'curved':'segmented',ridgeRatio:.5,radialRings:4,vaultSegments:8,cad:undefined};
 if(id==='continuous-eave'){next.length=5.96;next.width=3.57;next.glassBaseHeight=35;}
 if(id==='pyramid-steel-grid'){next.length=next.width=7.9;next.glassBaseHeight=50;next.openingSides=undefined;next.openingDiagonal=undefined;next.openingSurvey='regular';}
 if(p.sideSelection==='manual')next.sides=[...p.sides];
 if(s.pitch!==undefined){const rise=pitchRise(next,s.pitch);if(Number.isFinite(rise))next.high=next.low+rise;}
 return next;
}
function pitchRun(p:Project){
 const opening=resolveOpening(p);
 if(p.heightMode==='pyramid'||p.heightMode==='radial'){
  if(opening.radius!==undefined&&!opening.polygon.length){const n=Math.max(12,Math.ceil(arcSegments(opening.radius,2*Math.PI,curveTolerance(p.curveToleranceMm))/4)*4);return opening.radius*Math.cos(Math.PI/n);}
  const c=centroid(opening.polygon);
  return Math.min(...opening.polygon.map((a,i)=>{const b=opening.polygon[(i+1)%opening.polygon.length];return Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/Math.hypot(b[0]-a[0],b[1]-a[1]);}));
 }
 const span=p.fall==='width'?opening.width:opening.length;
 return p.heightMode==='gable'||p.heightMode==='hipridge'?span/2:span;
}
export function pitchRise(p:Project,degrees:number){try{return pitchRun(p)*Math.tan(degrees*Math.PI/180)*100;}catch{return NaN;}}
export function referencePitch(p:Project){try{return Math.atan((p.high-p.low)/100/pitchRun(p))*180/Math.PI;}catch{return NaN;}}
export function selectedSystem(p:Project){return skylightSystems.find(s=>s.id===p.systemId&&s.mode===(p.heightMode??'slope'));}
