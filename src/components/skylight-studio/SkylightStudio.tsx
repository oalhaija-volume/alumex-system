"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { PlanView } from "./plan-view";
import { SoftwareModel } from "./software-model";
import { OpeningDimensions } from "./opening-dimensions";
import { CadImport } from "./cad-import";
import { SideControls } from "./side-controls";
import { Button } from "./controls";
import { cutNames, fmt, heightNames, memberName, openingNames, shapeNames, sideNames, type Company, type CutMode, type HeightMode, type Opening, type PaneShape, type Project, type StockPlan } from "@/lib/skylight-engine/skylight";
import { configurationIssue } from "@/lib/skylight-engine/roof-layout";
import { applyCatalogPrices, compareGlassQuotes, quoteQuantities, setGlassPrice } from "@/lib/skylight-engine/pricing";
import { isOptionalBasePrice } from "@/lib/skylight-engine/optional-prices";
import { convertUsdToIqd } from "@/lib/skylight-engine/currency";
import { calculateSkylightDesign, defaultSkylightSnapshot, SKYLIGHT_ENGINE_VERSION, type SkylightDesignSnapshot, type SkylightInputIssue } from "@/lib/skylight-engine/snapshot";
import { applySystem, skylightSystems } from "@/lib/skylight-engine/skylight-systems";
import { curbMaterials, curbSpec } from "@/lib/skylight-engine/curb";
import { memberInclination } from "@/lib/skylight-engine/angles";
import { finishLabel, profileFinishKey } from "@/lib/skylight-engine/finishes";
import { profileCutMap } from "@/lib/skylight-engine/profile-cuts";
import { download, dxf, glassTemplatesDxf, membersCsv, panesCsv, quantitiesCsv } from "@/lib/skylight-engine/export";
import { engineeringDxf } from "@/lib/skylight-engine/engineering-dxf";
import "./studio.css";

type StudioProps = {
  initialSnapshot?: SkylightDesignSnapshot | null;
  onSnapshotChange?: (snapshot: SkylightDesignSnapshot) => void;
  projectLabel?: string;
  completionSlot?: ReactNode;
  inputIssues?: SkylightInputIssue[];
};

const fieldClass = "ss-field";
const subscribeReady = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
const numberValue = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? "" : value;
const numberInput = (value: string) => value === "" ? Number.NaN : Number(value);

function StockCutPlan({ label, plan }: { label: string; plan: StockPlan }) {
  return <details className="ss-stock"><summary>{label} · {fmt(plan.stockLength, 1)} م / روطة</summary>
    <p className="ss-muted">شفرة القص {fmt(plan.kerf * 1000, 0)} ملم لكل قطعة. {plan.optimization?.optimal ? "توزيع بالحد الأدنى للروطات." : "توزيع محسّن للقطع."}</p>
    <div className="ss-table-scroll"><table><thead><tr><th>النمط</th><th>القطع بالمتر</th><th>عدد الروطات</th><th>المتبقي / روطة</th><th>التسعير</th></tr></thead><tbody>{plan.patterns.map((pattern, i) => <tr key={i}><td>{i + 1}</td><td dir="ltr">{pattern.cuts.map(cut => fmt(cut, 3)).join(" + ")}</td><td>{pattern.quantity}</td><td dir="ltr">{fmt(pattern.waste, 3)} m</td><td>{pattern.countsAsFull ? "روطة كاملة" : "أطوال القطع"}{!pattern.fits && " · قطعة تتجاوز الروطة"}</td></tr>)}</tbody></table></div>
  </details>;
}

export function SkylightStudio({ initialSnapshot, onSnapshotChange, projectLabel, completionSlot, inputIssues = [] }: StudioProps) {
  const ready = useSyncExternalStore(subscribeReady, clientReady, serverReady);
  const [snapshot, setSnapshot] = useState<SkylightDesignSnapshot>(() => initialSnapshot ?? defaultSkylightSnapshot());
  const [view, setView] = useState<"3d" | "2d" | "section">("3d");
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [panePage, setPanePage] = useState(0);
  const [exportError, setExportError] = useState("");
  const { project, company, prices, currency, glassOption, engineVersion } = snapshot;
  const legacyEngine = engineVersion === "53";
  const missingPrices = new Set(inputIssues.filter(issue => issue.kind === 'price').map(issue => issue.id));
  const missingQuantities = new Set(inputIssues.filter(issue => issue.kind === 'quantity').map(issue => issue.id));
  useEffect(() => { onSnapshotChange?.(snapshot); }, [snapshot, onSnapshotChange]);

  const result = useMemo(() => {
    try { return { design: calculateSkylightDesign({ engineVersion, project, company }), error: "" }; }
    catch (error) { return { design: null, error: error instanceof Error ? error.message : "راجع بيانات التصميم." }; }
  }, [engineVersion, project, company]);
  const design = result.design;
  const effectivePrices = useMemo(() => glassOption === "custom" ? prices : setGlassPrice(prices, glassOption), [prices, glassOption]);
  const quote = useMemo(() => design ? quoteQuantities(design.rows, effectivePrices, design.company.waste) : null, [design, effectivePrices]);
  const comparison = useMemo(() => design ? compareGlassQuotes(design.rows, prices, design.company.waste) : null, [design, prices]);
  const conversion = quote ? convertUsdToIqd(quote.total, currency.iqdPerUsd) : null;
  const cutMap = useMemo(() => design ? profileCutMap(design) : null, [design]);
  const member = design?.members.find(item => item.id === selected);
  const pane = design?.panes.find(item => item.id === selected);
  const cuts = cutMap?.get(selected);
  const curb = curbSpec(project);
  const pageCount = Math.max(1, Math.ceil((design?.panes.length ?? 0) / 25));
  const safePage = Math.min(panePage, pageCount - 1);

  function updateProject(next: Project) { setSnapshot(current => ({ ...current, project: next })); }
  function patchProject(patch: Partial<Project>) { setSnapshot(current => ({ ...current, project: { ...current.project, ...patch } })); }
  function patchCompany(patch: Partial<Company>) { setSnapshot(current => ({ ...current, company: { ...current.company, ...patch } })); }
  function upgradeEngine() {
    setSnapshot(current => ({ ...current, engineVersion: SKYLIGHT_ENGINE_VERSION }));
    setSelected("");
    setPanePage(0);
    setExportError("");
  }
  function updatePrice(id: string, value: string) {
    setSnapshot(current => ({ ...current, prices: { ...current.prices, [id]: value }, ...(id.startsWith("glass") ? { glassOption: "custom" } : {}) }));
  }
  function chooseOpening(opening: Opening) {
    const size = Math.min(project.width, project.length);
    updateProject({ ...project, opening, systemId: undefined, cad: undefined, openingSides: undefined, openingDiagonal: undefined, openingSurvey: undefined, ...(opening === "circle" || opening === "square" ? { length: size, width: size } : {}), circleRadius: opening === "circle" ? size / 2 : undefined, polygonCount: opening === "polygon" ? 8 : undefined, polygonRadius: opening === "polygon" ? size / 2 : undefined, cutMode: project.cutMode === "custom" && opening !== "custom" ? "equal" : project.cutMode });
  }
  function exportFile(format: "quantities" | "glass" | "members" | "dxf2d" | "dxf3d" | "templates" | "engineering") {
    if (!design) return;
    setExportError("");
    try {
      const prefix = "Alumex-skylight";
      if (format === "quantities") download(`${prefix}-prices.csv`, quantitiesCsv(design, effectivePrices, currency), "text/csv;charset=utf-8");
      else if (format === "glass") download(`${prefix}-glass.csv`, panesCsv(design), "text/csv;charset=utf-8");
      else if (format === "members") download(`${prefix}-profiles.csv`, membersCsv(design), "text/csv;charset=utf-8");
      else if (format === "templates") download(`${prefix}-glass-1-to-1.dxf`, glassTemplatesDxf(design), "application/dxf");
      else if (format === "engineering") download(`${prefix}-engineering.dxf`, engineeringDxf(design), "application/dxf");
      else download(`${prefix}-${format === "dxf3d" ? "3D" : "2D"}.dxf`, dxf(design, format === "dxf3d"), "application/dxf");
    } catch (error) { setExportError(error instanceof Error ? error.message : "تعذر تصدير الملف."); }
  }

  return <fieldset className="skylight-studio" dir="rtl" lang="ar" data-testid="skylight-studio" aria-label="حاسبة تصميم السكايلايت" aria-busy={!ready} disabled={!ready}>
    <header className="ss-heading">
      <div><p className="ss-eyebrow">ALUMEX · SKYLIGHT</p><h1>تصميم وحساب السكايلايت</h1><p>{projectLabel ?? "صمّم سكايلايت واحداً واحسب الكميات وسعر البيع."}</p></div>
      <div className="ss-heading-badges"><span className="ss-badge">سكايلايت واحد · سعر بيع نهائي</span><span className="ss-badge" data-testid="skylight-engine-version">إصدار الحساب {engineVersion}</span></div>
    </header>

    {legacyEngine && <section className="ss-panel ss-engine-update" aria-label="إصدار حساب السكايلايت">
      <div><h2>الحساب المحفوظ بالإصدار 53</h2><p className="ss-muted">تبقى هندسة التصميم وكمياته حسب الإصدار المحفوظ. التحديث يعيد حساب المسودة بالإصدار {SKYLIGHT_ENGINE_VERSION} مع الاحتفاظ بالقياسات والأسعار المدخلة.</p></div>
      <Button variant="outline" data-testid="skylight-upgrade-engine" onClick={upgradeEngine}>تحديث المسودة إلى الإصدار {SKYLIGHT_ENGINE_VERSION}</Button>
    </section>}

    <div className="ss-overview" aria-label="ملخص التصميم">
      <article><span>مساحة الزجاج</span><strong dir="ltr">{design ? fmt(design.area, 2) : "—"} <small>m²</small></strong></article>
      <article><span>ألواح الزجاج</span><strong>{design?.panes.length ?? "—"}</strong></article>
      <article><span>Mullion · M</span><strong dir="ltr">{design ? fmt(design.mLength, 2) : "—"} <small>m</small></strong></article>
      <article><span>Transom · T</span><strong dir="ltr">{design ? fmt(design.tLength, 2) : "—"} <small>m</small></strong></article>
    </div>

    <div className="ss-layout">
      <aside className="ss-panel ss-design-inputs" aria-label="إعدادات السكايلايت">
        <h2>الشكل والقياسات</h2>
        <label className={fieldClass}>نموذج من مكتبة الأنظمة<select data-testid="skylight-system" value={project.systemId ?? ""} onChange={event => { if (event.target.value) updateProject(applySystem(project, event.target.value)); else patchProject({ systemId: undefined }); }}><option value="">تصميم حسب القياسات</option>{skylightSystems.filter(system => !legacyEngine || system.id !== "pyramid-steel-grid").map(system => <option key={system.id} value={system.id}>{system.name}</option>)}</select></label>
        <label className={fieldClass}>شكل الفتحة<select data-testid="skylight-opening-type" value={project.opening ?? "rectangle"} onChange={event => chooseOpening(event.target.value as Opening)}>{Object.entries(openingNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <div className="ss-field-grid"><label className={fieldClass}>الطول (م)<input data-testid="skylight-length" type="number" min="0.3" max="50" step="0.001" value={numberValue(project.length)} disabled={!!project.cad || project.opening === "circle"} onChange={event => { const length = numberInput(event.target.value); patchProject({ length, ...(project.opening === "square" ? { width: length } : {}), openingSides: undefined, openingDiagonal: undefined }); }} /></label><label className={fieldClass}>العرض (م)<input data-testid="skylight-width" type="number" min="0.3" max="50" step="0.001" value={numberValue(project.width)} disabled={!!project.cad || project.opening === "circle" || project.opening === "square"} onChange={event => patchProject({ width: numberInput(event.target.value), openingSides: undefined, openingDiagonal: undefined })} /></label></div>
        <details className="ss-details"><summary>جميع أضلاع الفتحة والقطر</summary><OpeningDimensions project={project} onChange={updateProject} /></details>
        <label className={fieldClass}>شكل الارتفاع<select data-testid="skylight-height-type" value={project.heightMode ?? "slope"} disabled={project.cad?.mode === "model"} onChange={event => patchProject({ heightMode: event.target.value as HeightMode, systemId: undefined })}>{Object.entries(heightNames).map(([key, label]) => <option key={key} value={key} disabled={!!configurationIssue({ ...project, heightMode: key as HeightMode })}>{label}</option>)}</select></label>
        <div className="ss-field-grid"><label className={fieldClass}>ارتفاع الحافة (سم)<input data-testid="skylight-low" type="number" min="0" max="2000" value={numberValue(project.low)} disabled={project.cad?.mode === "model"} onChange={event => patchProject({ low: numberInput(event.target.value) })} /></label><label className={fieldClass}>ارتفاع القمة (سم)<input data-testid="skylight-high" type="number" min="0" max="2000" value={numberValue(project.high)} disabled={project.cad?.mode === "model"} onChange={event => patchProject({ high: numberInput(event.target.value) })} /></label></div>
        <label className={fieldClass}>اتجاه الميل<select value={project.fall} onChange={event => patchProject({ fall: event.target.value as Project["fall"] })}><option value="width">باتجاه العرض</option><option value="length">باتجاه الطول</option></select></label>
        <label className={fieldClass}>التقطيع<select value={project.cutMode ?? "equal"} onChange={event => patchProject({ cutMode: event.target.value as CutMode, cad: event.target.value === "custom" || project.opening === "custom" ? project.cad : undefined })}>{Object.entries(cutNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {project.cutMode === "shape" && <label className={fieldClass}>شكل قطع الزجاج<select value={project.paneShape ?? "rectangle"} onChange={event => patchProject({ paneShape: event.target.value as PaneShape })}>{Object.entries(shapeNames).map(([key, label]) => <option key={key} value={key} disabled={!!configurationIssue({ ...project, paneShape: key as PaneShape })}>{label}</option>)}</select></label>}
        {legacyEngine ? <label className={fieldClass}>الحد الأعلى لقص الزجاج (سم)<input data-testid="skylight-glass-limit" type="number" min="1" max="120" step="1" value={numberValue(company.limit)} onChange={event => patchCompany({ limit: numberInput(event.target.value) })} /></label> : <fieldset className="ss-glass-limits">
          <legend>أبعاد قص الزجاج</legend>
          <div className="ss-limit-presets" role="group" aria-label="مقاسات قص جاهزة">{[100, 120].map(limit => <Button key={limit} variant="outline" data-testid={`skylight-glass-limit-${limit}`} aria-pressed={company.limit === limit && (company.limitOther ?? company.limit) === limit} onClick={() => patchCompany({ limit, limitOther: limit })}><bdi dir="ltr">{limit} × {limit}</bdi> سم</Button>)}</div>
          <div className="ss-field-grid"><label className={fieldClass}>طول قص الزجاج (سم)<input data-testid="skylight-glass-limit" type="number" min="0.01" max="600" step="0.01" value={numberValue(company.limit)} onChange={event => patchCompany({ limit: numberInput(event.target.value), limitOther: company.limitOther ?? company.limit })} /></label><label className={fieldClass}>عرض قص الزجاج (سم)<input data-testid="skylight-glass-limit-other" type="number" min="0.01" max="600" step="0.01" value={numberValue(company.limitOther ?? company.limit)} onChange={event => patchCompany({ limitOther: numberInput(event.target.value) })} /></label></div>
          <p className="ss-muted">أدخل طولاً وعرضاً مستقلين حتى 600 سم. الحد يطبّق على أبعاد القص النهائية بعد زيادة الزجاج.</p>
        </fieldset>}
        <SideControls project={project} onChange={updateProject} />
        <details className="ss-details"><summary>القاعدة وشكل السطح</summary>
          <label className={fieldClass}>نوع إطار الارتكاز<select data-testid="skylight-curb-material" value={curb.material} onChange={event => patchProject({ curb: { ...curb, material: event.target.value as typeof curb.material } })}>{Object.entries(curbMaterials).filter(([key]) => !legacyEngine || key !== "other").map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <div className="ss-field-grid"><label className={fieldClass}>{design?.curb.followsRoof ? "الارتفاع الأدنى للقاعدة (سم)" : "ارتفاع القاعدة (سم)"}<input type="number" min="5" max="200" value={curb.height} onChange={event => patchProject({ curb: { ...curb, height: numberInput(event.target.value) } })} /></label><label className={fieldClass}>عرض القاعدة (سم)<input type="number" min="3" max="100" value={curb.width} onChange={event => patchProject({ curb: { ...curb, width: numberInput(event.target.value) } })} /></label></div>
          {design?.curb.followsRoof && <p className="ss-muted" data-testid="skylight-curb-follows-roof">من دون أجناب زجاجية، يتبع أعلى القاعدة حافة السقف ويبقى أسفلها مستوياً. الارتفاع الأدنى {fmt((design.curb.top - design.curb.bottom) * 100, 1)} سم · الأقصى {fmt(((design.curb.topMax ?? design.curb.top) - design.curb.bottom) * 100, 1)} سم.</p>}
          <label className={fieldClass}>ارتفاع القاعدة الزجاجية (سم)<input type="number" min="0" max="2000" value={project.glassBaseHeight ?? 0} onChange={event => patchProject({ glassBaseHeight: numberInput(event.target.value) })} /></label>
          <label className={fieldClass}>نسبة طول خط القمة<input type="number" min="0.05" max="0.95" step="0.05" value={project.ridgeRatio ?? 0.5} onChange={event => patchProject({ ridgeRatio: numberInput(event.target.value) })} /></label>
          <div className="ss-field-grid"><label className={fieldClass}>تقسيمات القبو<input type="number" min="2" max="64" value={project.vaultSegments ?? 8} onChange={event => patchProject({ vaultSegments: numberInput(event.target.value) })} /></label><label className={fieldClass}>حلقات القبة<input type="number" min="1" max="24" value={project.radialRings ?? 4} onChange={event => patchProject({ radialRings: numberInput(event.target.value) })} /></label></div>
          <label className={fieldClass}>تنفيذ زجاج القبو<select value={project.vaultGlazing ?? "segmented"} onChange={event => patchProject({ vaultGlazing: event.target.value as Project["vaultGlazing"] })}><option value="segmented">ألواح مسطحة مقسّمة</option><option value="curved">زجاج منحني</option></select></label>
          <label className={fieldClass}>سماحية المنحنيات (ملم)<input type="number" min="0.1" max="5" step="0.1" value={project.curveToleranceMm ?? 1} onChange={event => patchProject({ curveToleranceMm: numberInput(event.target.value) })} /></label>
        </details>
        <details className="ss-details"><summary>قواعد الحساب</summary>
          <p className="ss-muted">تُحفظ هذه القواعد مع حساب هذا السكايلايت.</p>
          {([{ key: "face", label: "عرض وجه البروفيل (سم)", min: 2, max: 15, step: 0.1 }, { key: "bite", label: "زيادة قص الزجاج لكل بُعد (سم)", min: 0, max: 7, step: 0.1 }, { key: "waste", label: "هدر المواد (%)", min: 0, max: 30, step: 0.1 }, { key: "gasketRuns", label: "مسارات جلدة الكرتن وول", min: 0, max: 100, step: 1 }, { key: "pressureRuns", label: "مسارات جلدة البرشر", min: 0, max: 100, step: 1 }, { key: "fixGasketRuns", label: "مسارات جلدة 4500", min: 0, max: 100, step: 1 }] as const).map(field => <label key={field.key} className={fieldClass}>{field.label}<input type="number" min={field.min} max={field.max} step={field.step} value={numberValue(company[field.key])} onChange={event => patchCompany({ [field.key]: numberInput(event.target.value) })} /></label>)}
          <label className="ss-checkbox"><input type="checkbox" checked={company.perimeterSealant !== false} onChange={event => patchCompany({ perimeterSealant: event.target.checked })} />عزل محيط السقف</label>
          <div className="ss-field-grid"><label className={fieldClass}>عرض وجه 4500 (سم)<input type="number" step="0.1" min="1" max="15" value={project.sideFixFace ?? ""} placeholder="حسب عرض البروفيل" onChange={event => patchProject({ sideFixFace: event.target.value === "" ? undefined : Number(event.target.value) })} /></label></div>
        </details>
      </aside>

      <div className="ss-main">
        <section className="ss-panel ss-viewer" aria-label="رسومات السكايلايت">
          <div className="ss-view-toolbar"><h2>معاينة التصميم</h2><div role="group" aria-label="نوع العرض">{([['3d', 'منظور 3D'], ['2d', 'مخطط 2D'], ['section', 'مقطع']] as const).map(([key, label]) => <Button key={key} data-testid={`skylight-view-${key}`} variant={view === key ? "default" : "outline"} aria-pressed={view === key} onClick={() => setView(key)}>{label}</Button>)}</div></div>
          <div className="ss-canvas">{design ? view === "3d" ? <SoftwareModel d={design} selected={selected} onSelect={setSelected} engineVersion={engineVersion} /> : <PlanView d={design} selected={selected} onSelect={setSelected} section={view === "section"} engineVersion={engineVersion} /> : <div className="ss-invalid" role="alert"><strong>راجع القياسات وخيارات التصميم</strong><p>{result.error}</p></div>}</div>
          {member && <div className="ss-selection" role="status"><strong>{member.id} · {memberName(member)}</strong><span dir="ltr">{fmt(member.length, 4)} m · {fmt(member.length * 100, 2)} cm</span><span>{finishLabel(member)} · {memberInclination(member) === null ? "ميل متغير" : `ميل ${fmt(memberInclination(member)!, 2)}°`}</span>{cuts && <span>الطرف A: {cuts.a.angle === null ? "تفصيل خاص" : `${fmt(cuts.a.angle, 2)}°`} · الطرف B: {cuts.b.angle === null ? "تفصيل خاص" : `${fmt(cuts.b.angle, 2)}°`}</span>}{member.kind === "m" && <label>تشطيب المقطع<select value={member.finish ?? "cap"} onChange={event => patchProject({ memberFinishes: { ...project.memberFinishes, [profileFinishKey(member)]: event.target.value as "cap" | "silicone" } })}><option value="cap">Pressure / Cap</option><option value="silicone">Silicone</option></select></label>}</div>}
          {pane && <div className="ss-selection" role="status"><strong>{pane.id} · {pane.group === "roof" ? "زجاج السقف" : sideNames[pane.group]}</strong><span dir="ltr">{fmt(pane.width * 1000, 2)} × {fmt(pane.height * 1000, 2)} mm · {fmt(pane.area, 4)} m²</span></div>}
          <p className="ss-muted ss-view-hint">اختر بروفيل أو لوحاً لعرض القياس الفعلي. أطوال المقاطع محسوبة مع الميل.</p>
        </section>
        {(project.opening === "custom" || project.cutMode === "custom") && <details className="ss-panel" open><summary>استيراد AutoCAD</summary><CadImport project={project} company={company} onApply={updateProject} /></details>}
        {design && design.warnings.length > 0 && <details className="ss-panel ss-warning"><summary>ملاحظات الحساب ({design.warnings.length})</summary><ul>{design.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul></details>}

        <section className="ss-panel ss-selling" aria-label="سعر بيع السكايلايت">
          <div className="ss-section-heading"><div><h2>سعر بيع السكايلايت</h2><p>الإجمالي لهذا السكايلايت فقط، دون إضافة هامش آخر.</p></div><span className="ss-badge">السعر النهائي</span></div>
          <div className="ss-field-grid"><label className={fieldClass}>خيار الزجاج<select data-testid="skylight-glass-option" value={glassOption} onChange={event => { const option = event.target.value as SkylightDesignSnapshot["glassOption"]; setSnapshot(current => ({ ...current, glassOption: option, prices: option === "custom" ? current.prices : setGlassPrice(current.prices, option) })); }}><option value="standard">عادي · 120 USD/m²</option><option value="laminated">لامينيت · 175 USD/m²</option><option value="custom">أسعار مخصصة من الجدول</option></select></label><label className={fieldClass}>سعر الصرف · دينار لكل دولار<input data-testid="skylight-exchange-rate" inputMode="decimal" maxLength={64} placeholder="أدخل سعر الصرف" value={currency.iqdPerUsd} onChange={event => setSnapshot(current => ({ ...current, currency: { ...current.currency, currency: "IQD", iqdPerUsd: event.target.value } }))} aria-invalid={currency.iqdPerUsd !== "" && conversion?.error === "rate"} /></label></div>
          <div className="ss-price-totals"><div><span>{quote?.complete ? "سعر البيع USD" : "مجموع البنود المسعّرة USD"}</span><strong data-testid="skylight-selling-usd" dir="ltr">{quote ? `$${fmt(quote.total, 2)}` : "—"}</strong></div><div><span>{quote?.complete ? "سعر البيع IQD" : "مجموع البنود المسعّرة IQD"}</span><strong data-testid="skylight-selling-iqd" dir="ltr">{conversion?.total !== null && conversion?.total !== undefined ? `IQD ${fmt(conversion.total, 0)}` : "—"}</strong></div></div>
          {comparison && <p className="ss-muted">بنفس الكميات: عادي ${fmt(comparison.standard.total, 2)} · لامينيت ${fmt(comparison.laminated.total, 2)}. {quote?.complete ? "" : "هذه مجاميع جزئية إلى أن تكتمل جميع البنود."}</p>}
          {quote && !quote.complete && <p className="ss-warning-text" role="status">أكمل الكميات والأسعار التالية: {quote.lines.filter(line => line.amount === null).map(line => line.label).join("، ")}.</p>}
          {conversion?.error === "rate" && <p className="ss-muted">أدخل سعر الصرف لتحويل الإجمالي إلى دينار قبل تحديث عرض السعر.</p>}
          {currency.iqdPerUsd !== "" && conversion?.error && <p role="alert" className="ss-error">{conversion.error === "rate" ? "سعر الصرف غير صالح. أدخل عدداً موجباً للدنانير لكل دولار." : "المبلغ يتجاوز النطاق المدعوم."}</p>}
          {completionSlot && <div className="ss-completion">{completionSlot}</div>}
        </section>
      </div>
    </div>

    <section className="ss-panel ss-materials" aria-labelledby="ss-materials-title">
      <div className="ss-section-heading"><div><h2 id="ss-materials-title">الكميات والتسعير</h2><p>الأسعار بالدولار. المبالغ اليدوية تُضاف مرة واحدة، وأسعار الروطات تتبع قاعدة القص الأصلية.</p></div><Button variant="outline" onClick={() => setSnapshot(current => ({ ...current, prices: applyCatalogPrices(current.prices), glassOption: current.glassOption === "laminated" ? "laminated" : "standard" }))}>إعادة تطبيق التسعيرة</Button></div>
      <p id="skylight-optional-base-prices" className="ss-muted">أسعار القاعدة والعزل والتغطية والفلاشينغ اختيارية. اتركها فارغة لاستبعاد تكلفتها من عرض السعر، أو أدخل السعر لإضافتها.</p>
      {design && quote ? <div className="ss-table-scroll"><table><thead><tr><th>البند</th><th>الكمية المحسوبة</th><th>كمية التسعير</th><th>سعر الوحدة USD</th><th>المبلغ USD</th></tr></thead><tbody>{design.rows.map((row, index) => <tr key={row.id}><th scope="row"><span dir="ltr">{row.label}</span><small>{row.ar}</small><details><summary>أساس الحساب</summary><p>{row.basis}</p></details></th><td>{row.id === "screws" ? <input id="skylight-quantity-screws" data-testid="skylight-screws" aria-invalid={missingQuantities.has("screws") || undefined} aria-describedby={missingQuantities.has("screws") ? "skylight-issue-quantity-screws" : undefined} aria-label="عدد البراغي Screws" type="number" min="0" max="1000000" step="1" value={numberValue(project.screwCount)} placeholder="العدد مطلوب" onChange={event => patchProject({ screwCount: event.target.value === "" ? undefined : Number(event.target.value) })} /> : row.unit === "USD" ? "مبلغ يدوي" : row.value === null ? "يحتاج إعداداً" : <span dir="ltr">{fmt(row.value, row.unit === "pcs" ? 0 : 3)} {row.unit}</span>}</td><td dir="ltr">{quote.lines[index].quantity === null ? "—" : `${fmt(quote.lines[index].quantity!, row.unit === "pcs" ? 0 : 3)} ${row.unit === "USD" ? "" : row.unit}`}</td><td><input id={`skylight-price-${row.id}`} data-testid={`price-${row.id}`} aria-invalid={missingPrices.has(row.id) || undefined} aria-describedby={missingPrices.has(row.id) ? `skylight-issue-price-${row.id}` : isOptionalBasePrice(row.id) ? "skylight-optional-base-prices" : undefined} aria-label={`سعر ${row.label}`} type="number" min="0" max="1000000000000" step="0.01" inputMode="decimal" value={effectivePrices[row.id] ?? ""} placeholder={isOptionalBasePrice(row.id) ? "اختياري" : "أدخل السعر"} onChange={event => updatePrice(row.id, event.target.value)} /></td><td dir="ltr">{quote.lines[index].amount === null ? "—" : fmt(quote.lines[index].amount!, 2)}</td></tr>)}</tbody></table></div> : <p className="ss-muted">صحّح التصميم لإظهار الكميات.</p>}
    </section>

    {design && <>
      <section className="ss-panel"><h2>خطة قص الروطات</h2>{design.rows.filter(row => !!row.stock).map(row => <StockCutPlan key={row.id} label={row.label} plan={row.stock!} />)}</section>
      <details className="ss-panel"><summary>البروفيلات وأطوالها ({design.members.length})</summary><label className={fieldClass}>بحث البروفيلات<input value={search} onChange={event => setSearch(event.target.value)} placeholder="رقم القطعة أو نوع البروفيل" /></label><div className="ss-table-scroll"><table><thead><tr><th>القطعة</th><th>المقطع</th><th>الموقع</th><th>الطول m</th><th>الميل</th><th>التشطيب</th></tr></thead><tbody>{design.members.filter(item => `${item.id} ${memberName(item)} ${item.role ?? ""}`.toLowerCase().includes(search.toLowerCase())).slice(0, 150).map(item => <tr key={item.id}><td><button className="ss-link" onClick={() => { setSelected(item.id); setView("3d"); }}>{item.id}</button></td><td>{memberName(item)}</td><td>{item.group === "roof" ? "السقف" : sideNames[item.group]}</td><td dir="ltr">{fmt(item.length, 4)}</td><td>{memberInclination(item) === null ? "متغيّر" : `${fmt(memberInclination(item)!, 2)}°`}</td><td>{finishLabel(item)}</td></tr>)}</tbody></table></div><p className="ss-muted">أول 150 نتيجة. ملف CSV يتضمن جميع المقاطع.</p></details>
      <details className="ss-panel"><summary>تفاصيل ألواح الزجاج ({design.panes.length})</summary><div className="ss-table-scroll"><table><thead><tr><th>اللوح</th><th>الموقع</th><th>العرض mm</th><th>الارتفاع mm</th><th>المساحة m²</th></tr></thead><tbody>{design.panes.slice(safePage * 25, safePage * 25 + 25).map(item => <tr key={item.id}><td><button className="ss-link" onClick={() => { setSelected(item.id); setView(item.group === "roof" ? "2d" : "3d"); }}>{item.id}</button></td><td>{item.group === "roof" ? "السقف" : sideNames[item.group]}</td><td dir="ltr">{fmt(item.width * 1000, 2)}</td><td dir="ltr">{fmt(item.height * 1000, 2)}</td><td dir="ltr">{fmt(item.area, 4)}</td></tr>)}</tbody></table></div><div className="ss-pagination"><Button variant="outline" disabled={safePage === 0} onClick={() => setPanePage(safePage - 1)}>السابق</Button><span>صفحة {safePage + 1} من {pageCount}</span><Button variant="outline" disabled={safePage + 1 >= pageCount} onClick={() => setPanePage(safePage + 1)}>التالي</Button></div></details>
      <section className="ss-panel ss-exports"><h2>التصدير والطباعة</h2><div className="ss-actions">{([['quantities', 'الكميات والأسعار CSV'], ['members', 'البروفيلات CSV'], ['glass', 'الزجاج CSV'], ['dxf2d', 'مخطط DXF 2D'], ['dxf3d', 'نموذج DXF 3D'], ['templates', 'قوالب الزجاج 1:1'], ['engineering', 'تفاصيل هندسية DXF']] as const).map(([format, label]) => <Button key={format} variant="outline" onClick={() => exportFile(format)}>{label}</Button>)}<Button variant="outline" onClick={() => window.print()}>طباعة الحساب</Button></div>{exportError && <p role="alert" className="ss-error">{exportError}</p>}</section>
    </>}
  </fieldset>;
}
