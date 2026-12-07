'use client';
import type {Project} from '@/lib/skylight-engine/skylight';
import {sideNames} from '@/lib/skylight-engine/skylight';
import {enclosureSideOrder,selectedEnclosureSides,setEnclosureSide} from '@/lib/skylight-engine/enclosure';

export function SideControls({project,onChange}:{project:Project;onChange:(p:Project)=>void}){
 const active=selectedEnclosureSides(project),imported=project.cad?.mode==='model';
 return <fieldset className="side-controls" aria-label="اختيار الأجناب والواجهات" disabled={imported}>
  <legend>الجهات المطلوبة</legend>
  <div className="side-controls-grid">{enclosureSideOrder.map(side=><label key={side} data-side-option={side}>
   <input type="checkbox" aria-label={`تفعيل ${sideNames[side]}`} checked={active.includes(side)} onChange={e=>onChange(setEnclosureSide(project,side,e.target.checked))}/>
   <span>{sideNames[side]}</span>
  </label>)}</div>
  <p>{imported?'الجهات من نموذج CAD المكتمل؛ لتعديلها غيّر طبقات الملف وأعد تطبيقه.':'فعّل أو ألغِ كل جهة بصورة مستقلة. تتحدث الرسومات والكميات والتسعيرة حسب اختيارك.'}</p>
  {project.opening==='circle'&&<small>في الدائرة يطبق الاختيار على قطاعات المحيط المقابلة لكل جهة.</small>}
 </fieldset>;
}
