'use client';
import {Input} from './controls';
import {fmt,type Project} from '@/lib/skylight-engine/skylight';
import {cornerLabel,openingSides,openingSurveyMode,resolveOpening,withOpeningSides} from '@/lib/skylight-engine/opening';

export function OpeningDimensions({project:p,onChange}:{project:Project;onChange:(p:Project)=>void}){
 let geometry:ReturnType<typeof resolveOpening>|undefined,error='';try{geometry=resolveOpening(p);}catch(e){error=e instanceof Error?e.message:'راجع الأبعاد.';}
 const shape=p.opening??'rectangle',sides=shape==='circle'?[]:p.cad?geometry?.sides??[]:openingSides(p),polygon=geometry?.polygon??[];
 const quad=shape==='square'||shape==='rectangle',mode=openingSurveyMode(p);
 const edgeOrder=quad?[0,2,1,3]:sides.map((_,i)=>i);
 const chooseMode=(next:'regular'|'measured')=>{
  if(next==='regular'){
   const length=sides[0],width=shape==='square'?length:sides[1];
   onChange({...p,openingSurvey:'regular',length,width});
  }else{
   const stored=p.openingSides??sides;
   onChange({...p,openingSurvey:'measured',openingSides:[...stored]});
  }
 };
 const setSide=(i:number,value:number)=>{
  if(quad&&mode==='regular'&&!p.cad){
   const length=i%2===0?value:sides[0],width=shape==='square'?length:(i%2===1?value:sides[1]);
   onChange({...p,openingSurvey:'regular',length,width});
  }else{const next=[...sides];next[i]=value;onChange(withOpeningSides(quad?{...p,openingSurvey:'measured'}:p,next));}
 };
 const input=(value:number,label:string,onSet:(n:number)=>void,disabled=false)=><label className="field"><span>{label}</span><div className="unit-input"><Input aria-label={label} type="number" inputMode="decimal" min={shape==='polygon'?"0.01":"0.3"} max="50" step="0.001" disabled={disabled} value={Number.isFinite(value)?value:''} onChange={e=>onSet(e.target.value===''?NaN:Number(e.target.value))}/><em>م</em></div></label>;
 const width=geometry?.length??1,height=geometry?.width??1,scale=Math.min(230/width,130/height),x0=(340-width*scale)/2,y0=(195-height*scale)/2,point=(v:number[])=>[x0+v[0]*scale,y0+(height-v[1])*scale];
 const center=polygon.length?polygon.reduce((s,v)=>[s[0]+v[0]/polygon.length,s[1]+v[1]/polygon.length],[0,0]):[0,0];
 return <div className="opening-dimensions" aria-label="قياسات جميع أضلاع الفتحة">
  {quad&&!p.cad&&<fieldset className="survey-mode" aria-label="حالة أبعاد الفتحة"><legend>هل توجد فروقات بأبعاد الفتحة؟</legend><div className="survey-mode-options"><label><input type="radio" name="opening-survey-mode" aria-label="لا توجد فروقات" checked={mode==='regular'} onChange={()=>chooseMode('regular')}/><span>لا توجد فروقات</span></label><label><input type="radio" name="opening-survey-mode" aria-label="توجد فروقات" checked={mode==='measured'} onChange={()=>chooseMode('measured')}/><span>توجد فروقات</span></label></div><small>{mode==='regular'?'الأضلاع المتقابلة متساوية والزوايا قائمة 90°؛ في المربع جميع الأضلاع متساوية.':'أدخلي الأضلاع الأربعة والقطر AC المقاس من الموقع.'}</small></fieldset>}
  {shape==='circle'&&!p.cad?<><label className="field"><span>نصف القطر R</span><div className="unit-input"><Input aria-label="نصف قطر الفتحة الدائرية" type="number" inputMode="decimal" min="0.15" max="25" step="0.001" value={Number.isFinite(p.circleRadius??p.length/2)?p.circleRadius??p.length/2:''} onChange={e=>{const r=e.target.value===''?NaN:Number(e.target.value);onChange({...p,circleRadius:r,length:2*r,width:2*r,openingSides:undefined,openingDiagonal:undefined});}}/><em>م</em></div></label><p className="opening-equation" dir="ltr">(x − R)² + (y − R)² = R²<br/>A = πR² · D = 2R</p></>:<>
   {shape==='polygon'&&!p.cad&&<div className="field-grid"><label className="field"><span>عدد أضلاع الفتحة المنتظمة</span><Input aria-label="عدد أضلاع الفتحة" type="number" min="5" max="32" step="1" value={p.polygonCount??8} onChange={e=>onChange({...p,polygonCount:Number(e.target.value),polygonRadius:p.polygonRadius??Math.min(p.length,p.width)/2,openingSides:undefined,openingDiagonal:undefined})}/></label><label className="field"><span>نصف قطر الدائرة المحيطة بالمضلع</span><div className="unit-input"><Input aria-label="نصف قطر المضلع" type="number" min="0.15" max="25" step="0.01" value={p.polygonRadius??Math.min(p.length,p.width)/2} onChange={e=>onChange({...p,polygonRadius:Number(e.target.value),openingSides:undefined})}/><em>م</em></div></label></div>}
   <div className="field-grid opening-edge-fields">{edgeOrder.map((i,index)=><div key={i}>{input(sides[i],`${shape==='square'||shape==='rectangle'?`الضلع ${index+1} · `:''}${cornerLabel(i)}${cornerLabel((i+1)%sides.length)}`,n=>setSide(i,n),Boolean(p.cad))}</div>)}</div>
   {!p.cad&&quad&&mode==='measured'&&<label className="field survey-diagonal"><span>القطر AC المقاس · مطلوب</span><div className="unit-input"><Input aria-label="قياس القطر AC" required type="number" inputMode="decimal" min="0.001" max="100" step="0.001" placeholder="أدخل القطر المقاس بالموقع" value={p.openingDiagonal===undefined||!Number.isFinite(p.openingDiagonal)?'':p.openingDiagonal} onChange={e=>onChange(withOpeningSides({...p,openingSurvey:'measured',openingDiagonal:e.target.value===''?undefined:Number(e.target.value)},sides))}/><em>م</em></div>{p.openingDiagonal!==undefined&&<button className="text-button" type="button" onClick={()=>onChange(withOpeningSides({...p,openingSurvey:'measured',openingDiagonal:undefined},sides))}>إلغاء قياس القطر</button>}</label>}
   {quad&&!p.cad&&mode==='measured'&&!geometry&&<svg className="survey-diagram" viewBox="0 0 340 195" role="img" aria-label="رسم توضيحي لقياس القطر AC"><rect x="50" y="30" width="240" height="130" fill="#e1f0f0" stroke="#427a83" strokeWidth="2"/><line x1="50" y1="30" x2="290" y2="160" stroke="#c63d34" strokeWidth="3" strokeDasharray="7 4"/><g fill="#254c57" fontSize="14"><text x="30" y="24">A</text><text x="298" y="24">B</text><text x="298" y="180">C</text><text x="30" y="180">D</text><text x="160" y="105" fill="#c63d34">AC</text></g></svg>}
   {polygon.length>0&&polygon.length<=32&&<svg className="survey-diagram" viewBox="0 0 340 195" role="img" aria-label="مخطط أضلاع الفتحة وزواياها"><polygon points={polygon.map(v=>point(v).join(',')).join(' ')} fill="#e1f0f0" stroke="#427a83" strokeWidth="2"/>{polygon.length===4&&mode==='measured'&&<line x1={point(polygon[0])[0]} y1={point(polygon[0])[1]} x2={point(polygon[2])[0]} y2={point(polygon[2])[1]} stroke="#b58d48" strokeDasharray="5 4"/>}{polygon.map((v,i)=>{const q=polygon[(i+1)%polygon.length],mid=[(v[0]+q[0])/2,(v[1]+q[1])/2],c=point(center),a=point(v),m=point(mid),dx=m[0]-c[0],dy=m[1]-c[1],length=Math.hypot(dx,dy)||1;return <g key={i} textAnchor="middle" direction="ltr"><text x={a[0]+(a[0]<c[0]?-9:9)} y={a[1]+(a[1]<c[1]?-8:16)} fontSize="11" fill="#254c57">{cornerLabel(i)}</text><text x={a[0]*.74+c[0]*.26} y={a[1]*.74+c[1]*.26+4} fontSize="10" fill="#8e6b2e">{fmt(geometry!.angles[i],2)}°</text><text x={m[0]+dx/length*24} y={m[1]+dy/length*24+4} fontSize="10" fill="#385b65">{cornerLabel(i)}{cornerLabel((i+1)%polygon.length)} {fmt(geometry!.sides[i],3)} m</text></g>;})}</svg>}
   {shape==='polygon'&&!p.cad&&<><p className="field-help">كل الأضلاع ظاهرة للقياس؛ المضلع المنتظم يحتاج أضلاعاً متساوية. الزاوية الداخلية = (n−2) × 180° ÷ n.</p><button type="button" className="text-button" onClick={()=>onChange(withOpeningSides(p,Array(openingSides(p).length).fill(sides[0])))}>اعتماد قياس AB لجميع الأضلاع</button></>}{shape==='triangle'&&!p.cad&&<p className="field-help">المثلث محسوب من أضلاعه الثلاثة. الارتفاع العمودي {geometry?fmt(geometry.width,3):'—'} م؛ مجموع زواياه 180°.</p>}
   {!p.cad&&shape!=='triangle'&&shape!=='polygon'&&<p className="field-help">الأضلاع 1 و2 متقابلة (AB وCD)، والأضلاع 3 و4 متقابلة (BC وDA). أدخلي القياسات بالمتر؛ مثال 120 سم = 1.20 م.</p>}
   {geometry&&!p.cad&&quad&&geometry.estimatedDiagonal!==undefined&&<p className="survey-warning">مشروع سابق بقطر تقديري {fmt(geometry.estimatedDiagonal,3)} م. أدخلي القطر AC المقاس من الموقع لاعتماد الزوايا والقص والكميات.</p>}
   {geometry&&!p.cad&&['rectangle','square'].includes(shape)&&!geometry.rectangle&&geometry.estimatedDiagonal===undefined&&<p className="survey-warning">الفتحة غير منتظمة؛ الرسم محسوب بالأضلاع والقطر المدخل، وقد تختلف القطع الطرفية عن بعضها.</p>}
  </>}
  {error&&<p className="cad-error" role="alert">{error}</p>}
  <div className="opening-area"><span>مساحة الفتحة</span><strong dir="ltr">{geometry?fmt(geometry.area,3):'—'} <small>m²</small></strong></div>
 </div>;
}
