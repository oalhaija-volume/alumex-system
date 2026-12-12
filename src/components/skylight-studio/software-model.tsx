'use client';
import {memo,useEffect,useMemo,useRef,useState} from 'react';
import {Minus,Plus,RotateCcw} from './icons';
import {Button} from './controls';
import {type Design,type V3} from '@/lib/skylight-engine/skylight';
import {lowEavePartners} from '@/lib/skylight-engine/profile-cuts';
import {selectedProfileColor} from '@/lib/skylight-engine/profile-colors';
import {buildSoftwareShapes} from '@/lib/skylight-engine/software-scene';
import {steelReferenceAxes} from '@/lib/skylight-engine/steel-reference';
export const SoftwareModel=memo(function SoftwareModel({d,selected,onSelect,engineVersion='78'}:{d:Design;selected:string;onSelect:(id:string)=>void;engineVersion?:'53'|'78'}){
 const [yaw,setYaw]=useState(-.5),[pitch,setPitch]=useState(.82),[zoom,setZoom]=useState(1),drag=useRef<{x:number;y:number;distance:number;id?:string}|null>(null);
 const viewport=useRef<SVGSVGElement>(null),[aspect,setAspect]=useState(1),viewW=520*aspect;
 useEffect(()=>{const element=viewport.current;if(!element)return;const observer=new ResizeObserver(()=>{const {width,height}=element.getBoundingClientRect();if(width>0&&height>0)setAspect(v=>Math.abs(v-width/height)>.001?Math.max(.4,Math.min(4,width/height)):v);});observer.observe(element);return()=>observer.disconnect();},[]);
 const elevations=[...d.members.flatMap(m=>(m.path??[m.a,m.b]).map(p=>p[2])),...d.curb.faces.flat().map(p=>p[2])],minZ=Math.min(...elevations),maxZ=Math.max(...elevations);
 const unproject=([x,y,z]:V3)=>{const a=x-d.W/2,b=y-d.D/2,h=z-(minZ+maxZ)/2,u=a*Math.cos(yaw)-b*Math.sin(yaw),v=a*Math.sin(yaw)+b*Math.cos(yaw);return [u,v*Math.sin(pitch)-h*Math.cos(pitch),v*Math.cos(pitch)+h*Math.sin(pitch)]};
 const bounds=[...d.curb.faces.flat(),...d.members.flatMap(m=>m.path??[m.a,m.b]),[-1,0,0],[-1,d.D,0],[0,-1,0],[d.W,-1,0],[d.W,d.D,0]].map(p=>unproject(p as V3)),x0=Math.min(...bounds.map(p=>p[0])),x1=Math.max(...bounds.map(p=>p[0])),y0=Math.min(...bounds.map(p=>p[1])),y1=Math.max(...bounds.map(p=>p[1])),factor=Math.min((viewW-70)/(x1-x0),410/(y1-y0))*zoom;
 const project=(p:V3)=>{const q=unproject(p);return [viewW/2+(q[0]-(x0+x1)/2)*factor,255+(q[1]-(y0+y1)/2)*factor,q[2]];};
 const partner=useMemo(()=>lowEavePartners(d),[d]).get(selected);
 const shapes=useMemo(()=>buildSoftwareShapes(d),[d]);
 const steelAxes=useMemo(()=>engineVersion==='78'?steelReferenceAxes(d):[],[d,engineVersion]);
 const projected=shapes.map(s=>({...s,pts:s.points.map(project)})).sort((a,b)=>a.pts.reduce((s,v)=>s+v[2],0)/a.pts.length-b.pts.reduce((s,v)=>s+v[2],0)/b.pts.length);
 const line=(a:V3,b:V3)=>{const p=project(a),q=project(b);return `${p[0]},${p[1]} ${q[0]},${q[1]}`};
 const wp=project([d.W/2,-1,0]),dp=project([-1,d.D/2,0]);
 return <div className="software-model"><svg ref={viewport} viewBox={`0 0 ${viewW} 520`} aria-label="مجسّم ثلاثي الأبعاد قابل للتدوير" role="img" style={{touchAction:'none',cursor:'grab'}} onPointerDown={e=>{drag.current={x:e.clientX,y:e.clientY,distance:0,id:(e.target as Element).closest('[data-element]')?.getAttribute('data-element')??undefined};e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(!drag.current)return;const dx=e.clientX-drag.current.x,dy=e.clientY-drag.current.y;drag.current.distance+=Math.abs(dx)+Math.abs(dy);setYaw(v=>v+dx*.009);setPitch(v=>Math.max(.18,Math.min(1.4,v+dy*.007)));drag.current.x=e.clientX;drag.current.y=e.clientY}} onPointerCancel={()=>{drag.current=null}} onPointerUp={()=>{if(drag.current?.id&&drag.current.distance<5)onSelect(drag.current.id);drag.current=null}} onWheel={e=>setZoom(v=>Math.max(.4,Math.min(2,v*(e.deltaY>0?.94:1.06))))}>
   <defs><pattern id="soft-grid" width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".8" fill="#d9e3e8"/></pattern><filter id="soft-shadow"><feGaussianBlur stdDeviation="12"/></filter></defs><rect width={viewW} height="520" fill="url(#soft-grid)"/>
   <polygon points={[[0,0,0],[d.W,0,0],[d.W,d.D,0],[0,d.D,0]].map(v=>{const p=project([v[0],v[1],d.curb.bottom-.035]);return `${p[0]},${p[1]+10}`}).join(' ')} fill="#dfe9ed" opacity=".45"/>
   {projected.map(s=><polygon key={s.key} data-element={s.id} points={s.pts.map(p=>`${p[0]},${p[1]}`).join(' ')} fill={s.id===selected||s.id!==undefined&&s.id===partner?(s.kind==='glass'?'#70cbbb':selectedProfileColor):s.fill} opacity={s.id===selected&&s.kind==='glass'?.9:s.opacity} stroke={s.kind==='glass'?'#91bfc6':s.fill} strokeWidth={s.kind==='glass'?.35:.15}/>)}
   {steelAxes.length>0&&<g data-steel-reference="true" fill="none" stroke="#b32626" strokeWidth="1.5" pointerEvents="none"><title>محاور الهيكل الحديدي المرجعية؛ لا تدخل في كميات الألمنيوم</title>{steelAxes.map(([a,b],i)=><polyline key={i} points={line(a,b)}/>)}</g>}
   <g fill="none" stroke="#95aeba" strokeWidth="1"><polyline points={line([0,-.6,0],[d.W,-.6,0])}/><polyline points={line([-.6,0,0],[-.6,d.D,0])}/>{[0,d.W].map(x=><polyline key={x} points={line([x,-.45,0],[x,-.75,0])}/>)}{[0,d.D].map(y=><polyline key={y} points={line([-.45,y,0],[-.75,y,0])}/>)}</g>
   <g fill="#5f7f90" fontSize="14" textAnchor="middle" direction="ltr"><text x={wp[0]} y={wp[1]}>{`${d.W.toFixed(2)} m`}</text><text x={dp[0]} y={dp[1]}>{`${d.D.toFixed(2)} m`}</text></g>
 </svg>{steelAxes.length>0&&<p className="ss-reference-note">الخطوط الحمراء محاور توضيحية للهيكل الحديدي. المقطع والوصلات والأحمال والتسعير تحتاج اعتماداً مستقلاً.</p>}<div className="model-tools"><Button variant="outline" aria-label="تدوير المجسم يميناً" onClick={()=>setYaw(v=>v+.3)}>تدوير يمين</Button><Button variant="outline" aria-label="تدوير المجسم يساراً" onClick={()=>setYaw(v=>v-.3)}>تدوير يسار</Button><Button variant="outline" aria-label="رفع زاوية العرض" onClick={()=>setPitch(v=>Math.min(1.4,v+.15))}>رفع العرض</Button><Button variant="outline" aria-label="خفض زاوية العرض" onClick={()=>setPitch(v=>Math.max(.18,v-.15))}>خفض العرض</Button><Button size="icon" variant="outline" aria-label="إعادة زاوية العرض" onClick={()=>{setYaw(-.5);setPitch(.82);setZoom(1)}}><RotateCcw/></Button><Button size="icon" variant="outline" aria-label="تكبير" onClick={()=>setZoom(v=>Math.min(2,v*1.2))}><Plus/></Button><Button size="icon" variant="outline" aria-label="تصغير" onClick={()=>setZoom(v=>Math.max(.4,v/1.2))}><Minus/></Button></div><span className="orbit-hint">اسحب للتدوير · مرّر للتقريب · اضغط بروفيل أو لوح · شكل قص البروفيل أدناه</span></div>
});
