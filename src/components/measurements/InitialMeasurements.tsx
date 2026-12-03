"use client";
import {MeasurementCompletionDialog} from "./MeasurementCompletionDialog";
import {MeasurementReports} from "./MeasurementReports";
import type {MeasurementCompletion} from "@/lib/measurements/completion";
import { CurtainWallCaptureEditor } from './CurtainWallCaptureEditor';
import { CurtainWallCapturePreview } from './CurtainWallCapturePreview';
import { SkylightCaptureEditor } from './SkylightCaptureEditor';
import { SkylightCapturePreview } from './SkylightCapturePreview';
import { ClientCancellation } from './ClientCancellation';
import { MeasurementDelayNotice } from './MeasurementDelayNotice';
import { visitOutcomeLabel } from '@/lib/workflow/projectLog';
import type { FieldActor, FieldProject } from '@/lib/offline/types';
import { ProjectNameEditor } from '@/components/workflow/ProjectNameEditor';
import { canEditOpeningEntry } from '@/lib/measurements/openingOwnership';
import { canPrepareQuotation } from '@/lib/auth/permissions';
import { useMobileOutdoor } from "@/components/workflow/MobileOutdoorContext";
import { ProjectRecord } from '@/components/workflow/ProjectRecord';
import Link from "next/link";
import { useRouter } from 'next/navigation';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { readFieldState } from "@/lib/offline/store";
import { fieldFetch,isDeviceWorkspace } from "@/lib/offline/client";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/I18nProvider";
import { normalizeRegistrationOpening, registrationRoomOptions, registrationStructureTypes, type CurtainWallCapture, type SkylightCapture, type RegistrationOpening, type RegistrationStructure } from "@/lib/measurements/registrationOpening";

const measurementFloors = ["GF", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "Roof", "Basement"];
const field = "mt-2 h-12 w-full rounded-md border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100";
export function InitialMeasurements({projectId,role,actor}:{projectId:string;role?:string;actor?:FieldActor}) {
  const router=useRouter();
  const mobileOutdoor = useMobileOutdoor();
  const canQuote = canPrepareQuotation(role);
  const {t,term,errorMessage,formatNumber} = useI18n();
  const [project,setProject] = useState<FieldProject|null>(null);
  const [projectRecordError,setProjectRecordError] = useState(false);
  const [openings,setOpenings] = useState<RegistrationOpening[]>([]);
  const [openingFilter,setOpeningFilter] = useNavigationState<'all'|'skylight'>(`measurements.${projectId}.openingFilter`,'all');
  const [floor,setFloor] = useState("");
  const [otherFloor,setOtherFloor] = useState("");
  const commercial=project?.building_type==='commercial_building';
  const [workArea,setWorkArea] = useState<"facade"|"internal"|"">("");
  const [facadeNumber,setFacadeNumber] = useState("1");
  const [room,setRoom] = useState("");
  const [otherRoom,setOtherRoom] = useState("");
  const [width,setWidth] = useState("");
  const [curtainWall,setCurtainWall] = useState<CurtainWallCapture>({note:''});
  const [skylight,setSkylight] = useState<SkylightCapture>({sections:[]});
  const [photoBusy,setPhotoBusy] = useState(false);
  const [quantity,setQuantity] = useState("1");
  const [height,setHeight] = useState("");
  const [structuralType,setStructuralType] = useState<RegistrationStructure|"">("");
  const wholeFacade=structuralType==='Facade';
  const facades=openings.filter(o=>o.structuralType==='Facade');
  const internalOpenings=openings.filter(o=>o.structuralType!=='Facade');
  const skylightCount=internalOpenings.filter(o=>o.structuralType==='Skylight').length;
  const showSkylights=openingFilter==='skylight'&&skylightCount>0;
  const nextFacadeNumber=()=>String(Math.max(0,...openings.map(o=>o.facadeNumber??0))+1);
  function chooseWorkArea(area:'facade'|'internal'){
    setWorkArea(area);setRoom('');setOtherRoom('');setStructuralType(area==='facade'?'Facade':'');
    setOpeningType('');setHasArch('');setHasRollerShutter(false);setQuantity('1');
    setFloor('');setOtherFloor('');setWidth('');setHeight('');
    if(area==='facade')setFacadeNumber(nextFacadeNumber());
  }
  const [openingType,setOpeningType] = useState("");
  const [hasRollerShutter,setHasRollerShutter] = useState(false);
  const [hasArch,setHasArch] = useState<boolean|"">("");
  const [draftId,setDraftId] = useState("");
  const [editing,setEditing] = useState<RegistrationOpening|null>(null);
  const [editOperationId,setEditOperationId] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const focusFacadeForm = useRef(false);
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [canDelay,setCanDelay] = useState(false);
  const [canCancel,setCanCancel] = useState(false);
  const [delayNote,setDelayNote] = useState('');
  const [delayReason,setDelayReason] = useState<'client_no_answer'|'site_closed'|'client_delay'>('client_no_answer');
  const [finishOpen,setFinishOpen] = useState(false);
  const [finished,setFinished] = useState(false);
  useEffect(()=>{
    if(finished||workArea!=='facade'||!focusFacadeForm.current)return;
    focusFacadeForm.current=false;
    formRef.current?.scrollIntoView({behavior:'smooth',block:'start'});
    formRef.current?.querySelector<HTMLInputElement>('input[type="number"]')?.focus({preventScroll:true});
  },[finished,workArea]);
  const endpoint = `/api/initial-measurements/${projectId}`;
  useEffect(()=>{
    const controller = new AbortController();
    let version=0;
    async function refresh(){
      const current=++version;
      try{
        const response=await fieldFetch(endpoint,{signal:controller.signal});
        const data=await response.json();
        if(controller.signal.aborted||current!==version)return;
        if(!response.ok)throw new Error(data.error);
        setProject(data.project);setProjectRecordError(data.recordError===true);setCanDelay(data.canDelayMeasurements===true);setCanCancel(data.canCancelProject===true);setOpenings(data.openings);setFinished(data.project.sales_status!=="new_lead");
        setDraftId(existing=>existing||crypto.randomUUID());setError("");
      }catch(cause){if(!controller.signal.aborted&&current===version)setError(cause instanceof Error?cause.message:"Unable to load measurements.");}
      finally{if(!controller.signal.aborted&&current===version)setLoading(false);}
    }
    void refresh();
    // Saved records may refresh after the form opens. Keep unsaved form inputs intact.
    if(isDeviceWorkspace())window.addEventListener('field-change',refresh);
    return()=>{controller.abort();window.removeEventListener('field-change',refresh);};
  },[endpoint]);
  function resetForm(){
    setWorkArea("");setFacadeNumber("1");setEditing(null);setEditOperationId("");setSkylight({sections:[]});setCurtainWall({note:''});setQuantity("1");setFloor("");setOtherFloor("");setRoom("");setOtherRoom("");setWidth("");setHeight("");setStructuralType("");setOpeningType("");setHasArch("");setHasRollerShutter(false);setDraftId(crypto.randomUUID());
  }
  function editOpening(opening:RegistrationOpening){
    if(saving||photoBusy||dirty)return;
    if(!canEditOpeningEntry(opening,actor,role)){setError('You can edit only openings you recorded.');return;}
    setWorkArea(opening.workArea??(commercial?"internal":""));setFacadeNumber(String(opening.facadeNumber??1));
    setEditing(opening);setEditOperationId(crypto.randomUUID());setDraftId(opening.id);
    setFloor(measurementFloors.includes(opening.floor)?opening.floor:"Other");setOtherFloor(measurementFloors.includes(opening.floor)?"":opening.floor);setRoom(opening.room);setOtherRoom(opening.otherRoom);setWidth(String(opening.width));setHeight(String(opening.height));setQuantity(String(opening.quantity??1));setStructuralType(opening.structuralType);setOpeningType(opening.openingType??"");setHasArch(opening.hasArch??false);setHasRollerShutter(opening.hasRollerShutter??false);setError("");setNotice("");
    formRef.current?.scrollIntoView({behavior:'smooth',block:'start'});
    formRef.current?.querySelector<HTMLInputElement|HTMLSelectElement>('input[type="number"], select')?.focus({preventScroll:true});
  }
  async function save(event:React.FormEvent) {
    event.preventDefault();
    if (saving || photoBusy) return;
    if(editing&&!canEditOpeningEntry(openings.find(opening=>opening.id===editing.id)??{},actor,role)){setError('You can edit only openings you recorded.');return;}
    if(commercial&&!workArea){setError('Choose Facade or Internal works.');return;}
    const opening = normalizeRegistrationOpening({...commercial&&{workArea,...(workArea==='facade'?{facadeNumber:Number(facadeNumber)}:{})},id:draftId,hasRollerShutter:structuralType==='Window'&&hasRollerShutter,hasArch:structuralType==='Curtain Wall'?editing?.structuralType==='Curtain Wall'&&editing.hasArch===true:['Window','Door'].includes(structuralType)?hasArch:false,quantity:Number(quantity),width:Number(width),height:Number(height),structuralType,openingType,floor:floor==="Other"?otherFloor:floor,room,otherRoom,...(!editing&&structuralType==='Curtain Wall'&&(curtainWall.photo||curtainWall.note.trim())?{curtainWall}:{}),...(!editing&&structuralType==='Skylight'&&(skylight.photo||skylight.drawing||skylight.sections.length)?{skylight}:{})});
    if(wholeFacade&&facades.some(o=>o.id!==draftId&&o.facadeNumber===Number(facadeNumber))){setError("This facade number is already saved. Edit it or choose another number.");return;}
    if (!opening) {setError(t("initialStep.invalid"));return;}
    setSaving(true);setError("");setNotice("");
    try {
      const response=await fieldFetch(endpoint,{method:editing?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(editing?{action:"edit-opening",opening,previous:editing,operationId:editOperationId}:opening)});
      const data=await response.json();if(!response.ok) throw new Error(data.error);
      setOpenings(current=>editing?current.map(row=>row.id===opening.id?{...row,...opening,workArea:opening.workArea,facadeNumber:opening.facadeNumber}:row):current.some(row=>row.id===opening.id)?current:[...current,{...opening,createdBy:actor?.id??null}]);
      setNotice(editing?term("Opening measurements updated."):wholeFacade?term("Facade saved."):t("initialStep.saved"));resetForm();
    } catch(cause) {setError(cause instanceof Error?cause.message:t("initialStep.failed"));}
    finally {setSaving(false);}
  }
  async function updateMeasurementStatus(action: "finish" | "reopen",completion?:MeasurementCompletion):Promise<boolean> {
    if (saving || photoBusy) return false;
    setSaving(true);setError("");
    try {
      const response = await fieldFetch(endpoint,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...completion})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const salesStatus = data.salesStatus === "ready_for_quotation" ? "ready_for_quotation" : "new_lead";
      setProject(current=>current?{...current,sales_status:salesStatus}:current);
      setFinished(salesStatus === "ready_for_quotation");setNotice("");setFinishOpen(false);return true;
    } catch(cause) {setError(cause instanceof Error ? cause.message : t("initialStep.failed"));return false;}
    finally {setSaving(false);}
  }
  async function updateVisit(action:'delay-measurements'|'cancel-project',note=delayNote) {
    if(saving||photoBusy)return;
    setSaving(true);setError('');setNotice('');
    try {
      const response=await fieldFetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,note:action==='delay-measurements'&&!note.trim()&&delayReason!=='client_delay'?visitOutcomeLabel(delayReason):note,...(action==='cancel-project'?{confirmed:true}:{reason:delayReason})})});
      const result=await response.json();if(!response.ok)throw new Error(result.error);
      const refreshed=await fieldFetch(endpoint);const data=await refreshed.json();if(!refreshed.ok)throw new Error(data.error);
      setProject(data.project);setCanDelay(data.canDelayMeasurements===true);setCanCancel(data.canCancelProject===true);setFinished(data.project.sales_status!=='new_lead');setDelayNote('');
    }catch(cause){setError(cause instanceof Error?cause.message:t('initialStep.failed'));}
    finally{setSaving(false);}
  }
  const cancelled = project?.sales_status === 'cancelled';
  const dirty = Boolean(editing || workArea || facadeNumber!=="1" || quantity !== "1" || width || height || structuralType || floor || otherFloor || room || otherRoom);
  async function refreshProjectName() {
    const response=await fieldFetch(endpoint);
    const data=await response.json();
    if(!response.ok)throw new Error(data.error);
    setProject(data.project);
  }
  return <section className="mx-auto w-full max-w-[760px] px-5 py-8 sm:px-8 sm:py-10">
    {role==='Outdoor Sales'&&<Link href="/projects" className="mb-4 inline-flex min-h-11 items-center text-sm font-semibold text-blue-700">{term('Back to my projects')}</Link>}
    <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">{t("initialStep.title")}</h1>
    <p className="mt-2 text-sm leading-6 text-slate-500">{project ? `${project.project_name} · ${term(project.project_number)}` : t("initialStep.description")}</p>
    {project&&actor&&<ProjectNameEditor project={project} actor={actor} onSaved={refreshProjectName}/>}
    {loading ? <p className="mt-6" role="status">{t("common.loading")}</p> : null}
    {error && !finishOpen ? <p role="alert" className="mt-5 rounded-md bg-red-50 p-3 text-sm text-red-700">{errorMessage(error)}</p> : null}
    <MeasurementCompletionDialog open={finishOpen} busy={saving} error={error} onCancel={()=>{setFinishOpen(false);setError('');}} onSubmit={completion=>updateMeasurementStatus('finish',completion)}/>
    <MeasurementReports key={String(finished)} projectId={projectId}/>
    <ProjectRecord projectId={projectId} project={project} loadError={projectRecordError} inactive={project?.measurement_delayed||cancelled}/>
    {project && <MeasurementDelayNotice project={project}/>}
    {project?.measurement_delayed && <div className="mt-4 space-y-3 text-sm"><p>{term(project.pending?'Visit saved on this device. It will return to Indoor Sales after sync.':'Returned to CRM. Indoor Sales will arrange and assign the next measurement visit.')}</p><Link href={canQuote?`/mini-crm#project-${projectId}`:'/dashboard'} className="inline-flex min-h-11 items-center font-semibold text-blue-700">{term(canQuote?'Open CRM':'Back to assignments')}</Link>{role==='Outdoor Sales'&&<Link href="/project-log" className="ms-4 inline-flex min-h-11 items-center font-semibold text-blue-700">{term('Open project log')}</Link>}</div>}
    {cancelled && <Link href="/dashboard" className="mt-4 inline-flex min-h-11 items-center font-semibold text-blue-700">{term('Back to dashboard')}</Link>}
    {project && canCancel && <ClientCancellation busy={saving||photoBusy} onSubmit={form=>void updateVisit('cancel-project',String(new FormData(form).get('note')??''))}/>}
    {project && !finished && !project.measurement_delayed && (canDelay && <details className="mt-5 rounded-lg border border-amber-200 bg-white p-4">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-amber-900">{term('Unable to take measurements')}</summary>
      <form aria-label={term('Report visit outcome')} onSubmit={event=>{event.preventDefault();void updateVisit('delay-measurements');}} className="mt-3">
        <fieldset disabled={saving||photoBusy}>
          <label className="block text-sm font-medium">{term('Visit outcome')}<select value={delayReason} onChange={event=>setDelayReason(event.target.value as typeof delayReason)} className={field}><option value="client_no_answer">{term('Client did not answer')}</option><option value="site_closed">{term('Site was closed')}</option><option value="client_delay">{term('Client asked to visit later')}</option></select></label>
          <label className="mt-4 block text-sm font-medium">{term(delayReason==='client_delay'?'Client delay note':'Visit notes (optional)')}<textarea required={delayReason==='client_delay'} maxLength={2000} value={delayNote} onChange={event=>setDelayNote(event.target.value)} className="mt-2 min-h-28 w-full rounded-md border border-slate-300 p-3 text-base"/></label>
          <p className="mt-2 text-xs leading-5 text-slate-600">{term('The project returns to CRM. Indoor Sales will assign the next measurement visit.')}</p>
          <button className="mt-4 min-h-12 rounded-md bg-amber-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{term('Return to Indoor Sales')}</button>
        </fieldset>
      </form>
    </details>)}
    {project?.additional_openings_state==='requested'&&<p role="status" className="mt-5 rounded-md bg-amber-50 p-4 text-sm text-amber-900">{term('Add the requested new openings, then submit them to Indoor Sales. Existing measurements are preserved.')}</p>}
    {project && !finished && !project.measurement_delayed ? <>
      <form ref={formRef} aria-label={term(wholeFacade?"Facade measurements":editing?"Edit opening measurements":"New opening measurements")} onSubmit={save} className="mt-7 rounded-lg border border-slate-200 bg-white p-5 sm:p-7">
        <fieldset disabled={saving||photoBusy} className="min-w-0 space-y-5">
          <legend className="mb-5 text-lg font-semibold text-slate-900">{wholeFacade?term("Facade {number}",{number:facadeNumber}):editing?`${term("Edit opening")} ${formatNumber(internalOpenings.findIndex(o=>o.id===editing.id)+1)}`:t("initialStep.opening",{number:formatNumber(internalOpenings.length+1)})}</legend>
          {commercial&&<fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-800">{term('Work area')}</legend>
            <div className="grid grid-cols-2 gap-3">{(['facade','internal'] as const).map(area=><label key={area} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-md border p-3 text-sm ${workArea===area?'border-blue-600 bg-blue-50':'border-slate-300'}`}>
              <input required type="radio" name="workArea" value={area} checked={workArea===area} disabled={!!editing} onChange={()=>chooseWorkArea(area)} className="h-4 w-4 accent-blue-600"/>{term(area==='facade'?'Facade':'Internal works')}
            </label>)}</div>
          </fieldset>}
          {commercial&&workArea==='facade'&&<label className="block text-sm font-medium text-slate-800">{term('Facade number')}
            <input aria-label={term('Facade number')} aria-describedby="facade-number-help" required type="number" inputMode="numeric" min="1" max="1000" step="1" value={facadeNumber} onChange={event=>setFacadeNumber(event.target.value)} className={field}/>
            <span id="facade-number-help" className="mt-2 block text-xs leading-5 text-slate-500">{term('Enter the full facade dimensions. Save each facade separately.')}</span>
          </label>}
          {!wholeFacade&&<div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-800">{t("initialStep.floor")}
              <select required aria-label={t("initialStep.floor")} value={floor} onChange={event=>{setFloor(event.target.value);setOtherFloor("");}} className={field}>
                <option value="">{term('Choose floor')}</option>
                {measurementFloors.map(value=><option key={value} value={value}>{term(value)}</option>)}
                <option value="Other">{term('Other')}</option>
              </select>
            </label>
            {(!commercial||workArea==='internal')&&<label className="block text-sm font-medium text-slate-800">{t("initialStep.room")}
              <select required aria-label={t("initialStep.room")} value={room} onChange={event=>{setRoom(event.target.value);setOtherRoom("");}} className={field}>
                <option value="">{t("initialStep.chooseRoom")}</option>
                {editing&&room&&!registrationRoomOptions.some(option=>option===room)&&<option value={room} disabled hidden>{t(`initialStep.rooms.${room}`)}</option>}
                {registrationRoomOptions.map(value=><option key={value} value={value}>{t(`initialStep.rooms.${value}`)}</option>)}
              </select>
            </label>}
          </div>}
          {!wholeFacade&&floor === "Other" && <label className="block text-sm font-medium text-slate-800">{term('Specify floor')}
            <input required maxLength={100} value={otherFloor} onChange={event=>setOtherFloor(event.target.value)} className={field}/>
          </label>}
          {(!commercial||workArea==='internal')&&room === "Other" ? <label className="block text-sm font-medium text-slate-800">{t("initialStep.otherRoom")}
            <input required maxLength={100} value={otherRoom} onChange={event=>setOtherRoom(event.target.value)} className={field} placeholder={t("initialStep.otherRoomPlaceholder")} />
          </label> : null}
          {!wholeFacade&&<label className="block text-sm font-medium text-slate-800">{t("initialStep.structure")}
            <select disabled={!!(editing?.hasCurtainWallCapture||editing?.curtainWall||editing?.hasSkylightCapture||editing?.skylight)} aria-label={t("initialStep.structure")} required className={field} value={structuralType} onChange={event=>{setStructuralType(event.target.value as RegistrationStructure);setOpeningType("");setHasArch("");setHasRollerShutter(false);setNotice("");}}>
              <option value="">{t("initialStep.choose")}</option>
              {registrationStructureTypes.map(type=><option key={type} value={type}>{t(`initialStep.types.${type}`)}</option>)}
            </select>
          </label>}
          {structuralType==='Window'&&<label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-md border p-3 text-sm ${hasRollerShutter?'border-blue-600 bg-blue-50':'border-slate-300'}`}>
            <input type="checkbox" checked={hasRollerShutter} onChange={event=>setHasRollerShutter(event.target.checked)} className="h-5 w-5 accent-blue-600"/>{term('Roller shutter')}
          </label>}
          {['Window','Door'].includes(structuralType)&&<fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-800">{term('Opening arch')}</legend>
            <div className="grid grid-cols-2 gap-3">{[true,false].map(value=><label key={String(value)} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-md border p-3 text-sm ${hasArch===value?"border-blue-600 bg-blue-50 text-slate-900":"border-slate-300 text-slate-700"}`}>
              <input required type="radio" name="hasArch" value={String(value)} checked={hasArch===value} onChange={()=>setHasArch(value)} className="h-4 w-4 accent-blue-600"/>{term(value?'Arch':'No arch')}
            </label>)}</div>
          </fieldset>}
          {structuralType === "Window" || structuralType === "Door" ? <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-800">{t("initialStep.movement")}</legend>
            <div className="grid grid-cols-2 gap-3">{["Sliding","Hinged"].map(type=><label key={type} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-md border p-3 text-sm ${openingType===type?"border-blue-600 bg-blue-50 text-slate-900":"border-slate-300 text-slate-700"}`}>
              <input required type="radio" name="openingType" value={type} checked={openingType===type} onChange={()=>setOpeningType(type)} className="h-4 w-4 accent-blue-600" />{t(`initialStep.${type}`)}
            </label>)}</div>
          </fieldset> : structuralType === "Louver" ? <p className="text-sm text-slate-600">{t("initialStep.louverHelp")}</p> : null}
          <div className="grid grid-cols-2 gap-4">
            <label className="block text-sm font-medium text-slate-800">{t("initialStep.width")}<input required type="number" inputMode="decimal" min="0.01" max="100000" step="0.01" className={field} value={width} onChange={event=>setWidth(event.target.value)} /></label>
            <label className="block text-sm font-medium text-slate-800">{(wholeFacade||structuralType==='Skylight')?term('Length (cm)'):t("initialStep.height")}<input required type="number" inputMode="decimal" min="0.01" max="100000" step="0.01" className={field} value={height} onChange={event=>setHeight(event.target.value)} /></label>
          </div>
          {!wholeFacade&&<><label className="block text-sm font-medium text-slate-800">{term('Number of identical openings')}<input required type="number" inputMode="numeric" min="1" max="10000" step="1" className={field} value={quantity} onChange={event=>setQuantity(event.target.value)} aria-describedby="opening-quantity-help"/></label>
          <p id="opening-quantity-help" className="text-xs leading-5 text-slate-500">{term('Use one entry for openings with the same dimensions, type, floor and room. Record different openings separately.')}</p></>}
          {editing&&(editing.hasSkylightCapture||editing.skylight)&&<p className="text-sm text-slate-600">{term('Saved skylight photos, drawings and sections are preserved.')}</p>}
          {editing&&(editing.hasCurtainWallCapture||editing.curtainWall)&&<p className="text-sm text-slate-600">{term('Saved Curtain Wall photo and note are preserved.')}</p>}
          {!editing&&structuralType==='Curtain Wall'&&<CurtainWallCaptureEditor key={draftId} value={curtainWall} onChange={setCurtainWall} busy={photoBusy||saving} onBusyChange={setPhotoBusy}/>}
          {!editing&&structuralType==='Skylight'&&<SkylightCaptureEditor key={draftId} value={skylight} onChange={setSkylight} busy={photoBusy||saving} onBusyChange={setPhotoBusy}/>}
          <button type="submit" className="min-h-12 w-full rounded-md bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{saving?t("common.loading"):editing?term("Save measurement changes"):wholeFacade?term("Save facade"):t("initialStep.add")}</button>
          {editing&&<button type="button" onClick={()=>{resetForm();setError("");}} className="min-h-12 w-full rounded-md border border-slate-300 px-4 text-sm font-semibold text-slate-700">{term("Cancel editing")}</button>}
        </fieldset>
      </form>
      {notice ? <p role="status" className="mt-4 text-sm text-green-800">{errorMessage(notice)}</p>:null}
    </> : null}
    {commercial&&facades.length>0&&<section className="mt-7 rounded-lg border border-slate-200 bg-white p-4" aria-label={term('Saved facades')}>
      <h2 className="font-semibold">{term('Saved facades')}</h2>
      <table className="mt-3 w-full text-start text-sm"><thead><tr>{['Facade','Width (cm)','Length (cm)','Edit'].map(label=><th className="py-3 text-start" key={label}>{term(label)}</th>)}</tr></thead>
        <tbody>{facades.map(facade=><tr key={facade.id} className="border-t border-slate-200">
          <th scope="row" className="py-3 text-start">{term('Facade {number}',{number:String(facade.facadeNumber)})}</th><td><bdi>{formatNumber(facade.width)}</bdi></td><td><bdi>{formatNumber(facade.height)}</bdi></td>
          <td>{!finished&&!project?.measurement_delayed&&!project?.additional_openings_original_ids?.includes(facade.id)&&canEditOpeningEntry(facade,actor,role)&&<button type="button" disabled={saving||photoBusy||dirty} aria-label={term('Edit facade {number}',{number:String(facade.facadeNumber)})} onClick={()=>editOpening(facade)} className="min-h-11 px-2 font-semibold text-blue-700 disabled:opacity-40">{term('Edit')}</button>}</td>
        </tr>)}</tbody>
      </table>
      {!finished&&!project?.measurement_delayed&&<div className="mt-3 flex flex-wrap gap-3">
        {(['facade','internal'] as const).map(area=><button key={area} type="button" disabled={saving||photoBusy||dirty} onClick={()=>{chooseWorkArea(area);formRef.current?.scrollIntoView({behavior:'smooth'});}} className="min-h-11 rounded-md border border-blue-200 px-3 text-sm font-semibold text-blue-700 disabled:opacity-40">{term(area==='facade'?'Add another facade':'Add internal opening')}</button>)}
      </div>}
      {finished&&project?.sales_status==='ready_for_quotation'&&!project.measurement_delayed&&!project.additional_openings_state&&<div className="mt-3">
        <button type="button" disabled={saving||photoBusy} onClick={async()=>{
          if(!await updateMeasurementStatus('reopen'))return;
          focusFacadeForm.current=true;chooseWorkArea('facade');
        }} className="min-h-11 rounded-md border border-blue-200 px-3 text-sm font-semibold text-blue-700 disabled:opacity-40">{term('Add another facade')}</button>
        <p className="mt-1 text-xs text-slate-500">{t('initialStep.reopen')}</p>
      </div>}
    </section>}
    {openings.length ? <div className="mt-7">
      {internalOpenings.length>0&&<>
      <h2 id="saved-openings-heading" className="text-base font-semibold text-slate-900">{t("initialStep.list",{count:formatNumber(internalOpenings.length)})}</h2>
      <p className="mt-2 text-sm text-slate-600">{term("Total openings")}: {formatNumber(internalOpenings.reduce((sum,opening)=>sum+(opening.quantity??1),0))}</p>
      {skylightCount>0&&<div role="group" aria-label={term('Filter openings')} className="mt-3 flex flex-wrap gap-2">
        {(['all','skylight'] as const).map(filter=><button key={filter} type="button" aria-pressed={filter==='skylight'?showSkylights:!showSkylights} onClick={()=>setOpeningFilter(filter)} className={`min-h-11 rounded-md border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${(filter==='skylight'?showSkylights:!showSkylights)?'border-blue-600 bg-blue-50 text-blue-800':'border-slate-300 bg-white text-slate-700'}`}>{term(filter==='all'?'All openings':'Skylights')} ({formatNumber(filter==='all'?internalOpenings.length:skylightCount)})</button>)}
      </div>}
      <p id="saved-openings-scroll-hint" className="mt-2 text-xs text-slate-500 sm:hidden">{t("initialStep.tableScrollHint")}</p>
      <div role="region" aria-labelledby="saved-openings-heading" tabIndex={0} className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
        <table className="w-full min-w-[640px] border-collapse text-start text-sm">
          <caption className="sr-only">{t("initialStep.list",{count:formatNumber(internalOpenings.length)})}</caption>
          <thead className="bg-slate-100 text-xs font-semibold text-slate-700">
            <tr>
              <th scope="col" className="sticky start-0 z-10 border-e border-slate-200 bg-slate-100 px-3 py-3 text-start">{t("initialStep.number")}</th>
              {["floor","room","structure","movement","width","height","quantity"].map(column=><th key={column} scope="col" className="whitespace-nowrap px-3 py-3 text-start">{commercial&&column==='room'?term('Work area / location'):column==='height'&&skylightCount>0?term(showSkylights?'Length (cm)':'Height / length (cm)'):t(`initialStep.${column}`)}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {internalOpenings.map((opening,index)=>showSkylights&&opening.structuralType!=='Skylight'?null:<tr key={opening.id} className={index%2===0?"bg-white":"bg-slate-50"}>
              <th scope="row" className={`sticky start-0 border-e border-slate-200 px-3 py-3 text-start font-semibold tabular-nums text-slate-700 ${index%2===0?"bg-white":"bg-slate-50"}`}>{formatNumber(index+1)}{!finished&&!project?.measurement_delayed&&!project?.additional_openings_original_ids?.includes(opening.id)&&canEditOpeningEntry(opening,actor,role)&&<button type="button" disabled={saving||photoBusy||dirty} aria-label={`${term('Edit opening')} ${formatNumber(index+1)}`} onClick={()=>editOpening(opening)} className="mt-1 block min-h-11 rounded-md px-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40">{term('Edit')}</button>}</th>
              <td className="max-w-40 break-words px-3 py-3 text-slate-700">{term(opening.floor)}</td>
              <td className="max-w-48 break-words px-3 py-3 text-slate-700">{opening.workArea==='internal'&&<span className="block text-xs text-slate-500">{term('Internal works')}</span>}{opening.workArea==='facade'?term('Facade {number}',{number:String(opening.facadeNumber)}):opening.room === "Other" ? opening.otherRoom : t(`initialStep.rooms.${opening.room}`)}</td>
              <td className="px-3 py-3 text-slate-900">{t(`initialStep.types.${opening.structuralType}`)}{opening.structuralType==='Skylight'&&<span className="mt-1 block text-xs font-medium text-slate-700">{term('Width × length (cm)')}: <bdi dir="ltr" className="whitespace-nowrap font-semibold tabular-nums">{formatNumber(opening.width)} × {formatNumber(opening.height)}</bdi></span>}{opening.hasRollerShutter&&<span className="mt-1 block text-xs font-semibold text-blue-700">{term('Roller shutter')}</span>}{['Window','Door'].includes(opening.structuralType)&&<span className="mt-1 block text-xs text-slate-500">{term(opening.hasArch?'Arch':'No arch')}</span>}</td>
              <td className="px-3 py-3 text-slate-700">{opening.openingType ? t(`initialStep.${opening.openingType}`) : "—"}</td>
              <td className="whitespace-nowrap px-3 py-3 font-medium tabular-nums text-slate-900"><bdi>{formatNumber(opening.width)}</bdi></td>
              <td className="whitespace-nowrap px-3 py-3 font-medium tabular-nums text-slate-900"><bdi>{formatNumber(opening.height)}</bdi></td>
              <td className="whitespace-nowrap px-3 py-3 font-semibold tabular-nums text-slate-900">{formatNumber(opening.quantity??1)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      </>}
      {internalOpenings.map((opening,index)=>opening.structuralType==='Curtain Wall'&&(opening.curtainWall||opening.hasCurtainWallCapture)?<CurtainWallCapturePreview key={opening.id} projectId={projectId} opening={opening} number={index+1}/>:null)}
      {internalOpenings.map((opening,index)=>opening.structuralType==='Skylight'&&(opening.skylight||opening.hasSkylightCapture)?<SkylightCapturePreview key={opening.id} projectId={projectId} opening={opening} number={index+1}/>:null)}
      {!finished && !project?.measurement_delayed ? <><button type="button" disabled={saving || photoBusy || dirty} onClick={()=>{if(role!=='Outdoor Sales'){void updateMeasurementStatus("finish");return;}if(project?.additional_openings_state==='requested'&&!openings.some(o=>!project.additional_openings_original_ids?.includes(o.id))){setError('Add at least one new opening before submitting this task.');return;}setError('');setFinishOpen(true);}} className="mt-5 min-h-12 w-full rounded-md bg-primary px-4 text-sm font-semibold text-material-on-primary hover:bg-primary-hover disabled:opacity-50">{saving ? t("common.loading") : t("initialStep.finish")}</button>{dirty ? <p className="mt-2 text-xs text-slate-500">{t("initialStep.unsaved")}</p>:null}</>:null}
    </div>:null}
    {!finished&&!cancelled&&!project?.measurement_delayed&&!openings.length&&canQuote&&<Link href={`/quotation/${projectId}`} className="mt-6 block rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm font-semibold text-blue-800">{term('Quote facade services or standalone products without window and door openings')}</Link>}
    {finished && !cancelled ? <div role="status" className="mt-6 space-y-4"><p className="text-slate-700">{canQuote ? t("initialStep.done") : term("Measurements submitted. Indoor Sales will prepare the quotation.")}</p>{project?.sales_status==='ready_for_quotation'&&!project.additional_openings_state&&<button disabled={saving||photoBusy} onClick={()=>void updateMeasurementStatus("reopen")} className="min-h-11 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold">{saving ? t("common.loading") : t("initialStep.reopen")}</button>}{!canQuote ? <Link href="/dashboard" className="block min-h-12 rounded-md bg-blue-600 px-5 py-3 text-center font-semibold text-white">{term(mobileOutdoor?"Back to assignments":"Back to dashboard")}</Link> : <Link href={`/quotation/${projectId}`} onClick={async event=>{if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.currentTarget.target&&event.currentTarget.target!=='_self'||event.currentTarget.hasAttribute('download'))return;event.preventDefault();const state=await readFieldState();if(!navigator.onLine || state?.queue.some(c=>c.projectId===projectId)){setError("Your measurements are saved on this device. Wait for synchronization before preparing a quotation.");return;}router.push(`/quotation/${projectId}`);}} className="block min-h-12 rounded-md bg-blue-600 px-5 py-3 text-center font-semibold text-white">{term("Continue to quotation")}</Link>}<Link href="/intake" className="block text-sm font-semibold text-blue-600">{t("registration.another")}</Link></div>:null}
  </section>;
}
