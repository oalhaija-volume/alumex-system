"use client";
/* eslint-disable @next/next/no-img-element -- Original stationery and signature-cell artwork retain their saved PDF geometry. */
import { Children, cloneElement, isValidElement, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { ContractSnapshot } from '@/lib/workflow/types';
import type { Agreement2027Product } from '@/lib/contracts/agreement2027Products';
import { hasPendingContractValues } from '@/lib/contracts/pendingValues';
import { hasPendingQuantityItems } from '@/lib/quotations/pendingQuantities';
import { balancedAgreement2027Pages } from '@/lib/contracts/agreement2027Pagination';
import { agreement2027ProductCards } from './Agreement2027SelectedProducts';
import layout from '../../../public/contracts/agreement-2027/template-layout.json';
import sourceStyles from './SourceAgreement2027Document.module.css';
import styles from './TypesetCompactAgreement2027Document.module.css';

type Props = {
  contract: ContractSnapshot;
  products: Agreement2027Product[];
  renderHeader: () => ReactNode;
  renderFields: (sourcePage: number, keys?: readonly string[], offsetY?: number) => ReactNode;
  renderCoverChecks: () => ReactNode;
};
type Block = { id: string; node: ReactNode; height: number; keepWithNext?: boolean; signature?: boolean; joinNext?: boolean };
const content = layout.layout.compact.contentRect;
const capacity = content[3] - content[1];
const signature = layout.layout.compact.bands.find(band => band.id === 'formal-signatures')!;
const number = (value: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(value);
const date = (input: string) => {
  if (!input) return '';
  const value = new Date(/^\d{4}-\d{2}-\d{2}$/.test(input) ? `${input}T12:00:00+03:00` : input);
  return Number.isFinite(value.getTime()) ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baghdad', day: '2-digit', month: '2-digit', year: 'numeric' }).format(value) : '';
};
function position(rect: number[]): CSSProperties {
  return { left: rect[0] / layout.pageSize.width * 100 + '%', top: rect[1] / layout.pageSize.height * 100 + '%', width: (rect[2] - rect[0]) / layout.pageSize.width * 100 + '%', height: (rect[3] - rect[1]) / layout.pageSize.height * 100 + '%' };
}
function measurementNode(node: ReactNode): ReactNode {
  if (!isValidElement<{ children?: ReactNode; [key: string]: unknown }>(node)) return node;
  const props = { ...node.props };
  for (const key of Object.keys(props)) if (key.startsWith('data-')) props[key] = undefined;
  if (props.children !== undefined) props.children = Children.map(props.children, measurementNode);
  return cloneElement(node, props);
}

// Splitting changes pagination only. Joining the chunks retains every saved
// character, including Unicode references and punctuation.
export function splitContractParagraph(text: string, limit = 1000): string[] {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('Paragraph limit must be a positive whole number.');
  const characters = Array.from(text);
  const result: string[] = [];
  for (let start = 0; start < characters.length;) {
    let end = Math.min(start + limit, characters.length);
    if (end < characters.length) {
      const candidate = characters.slice(start, end).join('');
      const sentences = [...candidate.matchAll(/[.!?؟؛]\s/g)];
      const sentence = sentences.at(-1);
      const sentenceEnd = sentence ? Array.from(candidate.slice(0, sentence.index! + sentence[0].length)).length : 0;
      const space = characters.slice(start, end).lastIndexOf(' ');
      if (sentenceEnd > limit * 0.65) end = start + sentenceEnd;
      else if (space > limit / 2) end = start + space + 1;
    }
    result.push(characters.slice(start, end).join(''));
    start = end;
  }
  return result;
}

function contractBlocks(contract: ContractSnapshot, products: Agreement2027Product[]): { flow: Block[]; annex: Block[] } {
  const agreement = contract.agreement2027!;
  const fields = agreement.fields;
  const pendingValues = hasPendingContractValues(contract.quotation);
  const pendingQuantities = hasPendingQuantityItems(contract.quotation);
  const flow: Block[] = [], annex: Block[] = [];
  function add(target: Block[], id: string, node: ReactNode, text = '', keepWithNext = false, height?: number) {
    target.push({ id, node, height: height ?? Math.max(20, Math.ceil(Array.from(text).length / 65) * 14 + 6), ...(keepWithNext ? { keepWithNext } : {}) });
  }
  function heading(target: Block[], id: string, text: string, attributes: Record<string, string | number> = {}) {
    add(target, id, <h3 className={styles.heading} data-contract-type-role="heading" {...attributes}>{text}</h3>, text, true);
  }
  function paragraphs(target: Block[], id: string, text: string, attributes: Record<string, string | number> = {}, bullet = false, table = false) {
    text.split('\n').forEach((paragraph, paragraphIndex) => {
      if (!paragraph) return;
      const chunks = splitContractParagraph(paragraph);
      chunks.forEach((chunk, part) => {
        const body = <p dir="auto" className={table ? styles.tableParagraph : styles.paragraph} data-contract-type-role={table ? 'table' : 'body'} {...attributes}>{chunk}</p>;
        add(target, `${id}-${paragraphIndex}-${part}`, bullet ? <div className={styles.bullet}><span aria-hidden="true">{part ? '' : '•'}</span>{body}</div> : body, chunk);
        if (part < chunks.length - 1) {
          target[target.length - 1].joinNext = true;
          target[target.length - 1].height -= 6;
        }
      });
    });
  }

  heading(flow, 'parties-heading', contract.template === 'hybered' ? 'عقد هجين (Hybered) — تجهيز وتركيب ألمنيوم وزجاج' : 'عقد اتفاقية — تجهيز وتركيب ألمنيوم وزجاج', { 'data-agreement-section': 'parties', ...(contract.template === 'hybered' ? { 'data-agreement-contract-type': 'hybered' } : {}) });
  paragraphs(flow, 'first-party', `الفريق الأول: ${fields.clientLegalName}\nاسم الشركة أو الجهة المنفذة للمشروع: ${fields.executingEntity}\nعنوان المشروع: ${contract.project.address ?? ''}\nوسائل تواصل معتمدة للمراسلات الرسمية:\nاتصال مباشر: ${fields.directPhone}\nواتساب: ${fields.whatsapp}\nالبريد الإلكتروني: ${fields.email}`);
  paragraphs(flow, 'second-party', 'الفريق الثاني: شركة خبراء الومكس لصناعة وتجارة الألمنيوم المحدودة\nALUMINIUM EXPERTS\nالعراق — بغداد / فرع الرصافة / كرادة / شارع مجمع المشن — فرع الكرخ / القادسية / قرب ساحة النسور\nالرقم الموحد: 6772\nالبريد الإلكتروني: INFO@ALUMEXIQ.COM');
  const created = new Date(contract.createdAt);
  const weekday = Number.isFinite(created.getTime()) ? new Intl.DateTimeFormat('ar-IQ', { timeZone: 'Asia/Baghdad', weekday: 'long' }).format(created) : '';
  paragraphs(flow, 'agreement-intro', `تم الاتفاق بين الفريقين في يوم ${weekday} الموافق ${date(contract.createdAt)}، وهما في الحالة المعتبرة شرعاً وقانوناً، على قيام الفريق الثاني بتنفيذ أعمال الألمنيوم للفريق الأول، وذلك وفق الشروط والأحكام التالية:`);

  contract.terms.forEach((clause, index) => {
    const clauseNumber = index + 1;
    heading(flow, `clause-${clauseNumber}-heading`, clause.title, { 'data-agreement-clause': clauseNumber, 'data-agreement-section': 'terms' });
    paragraphs(flow, `clause-${clauseNumber}`, clause.text, { 'data-agreement-clause-text': clauseNumber });
    if (index === 2) {
      const contractTotal = pendingValues ? agreement.total > 0 ? `${number(agreement.total)} + TBD` : 'TBD' : number(agreement.total);
      paragraphs(flow, 'contract-value', `قيمة العقد حسب عرض السعر المعتمد: ${contractTotal} دينار عراقي.\n${pendingValues ? pendingQuantities ? 'قيمة مؤقتة؛ البنود ذات الكميات أو الأسعار المحددة بـ TBD غير مشمولة بالمبلغ المعروف. تُحدد القيمة النهائية وجدول الدفعات بعد استكمال الكميات والأسعار.' : 'قيمة مؤقتة؛ أسعار السكاي لايت المحددة بـ TBD غير مشمولة. تُحدد القيمة النهائية وجدول الدفعات بعد إكمال التسعير.' : agreement.amountInWords}`);
      if (pendingValues) paragraphs(flow, 'payments-pending', pendingQuantities ? 'TBD — يُحدد جدول الدفعات بعد استكمال جميع الكميات والأسعار.' : 'TBD — يُحدد جدول الدفعات بعد تسعير جميع السكاي لايت.', { 'data-agreement-section': 'payments', 'data-payment-pending': 'true' });
      const schedules = agreement.paymentSchedules ?? [{ id: contract.template ?? 'residential', label: 'جدول الدفعات', stages: agreement.paymentSchedule }];
      (pendingValues ? [] : schedules).forEach((schedule, scheduleIndex) => {
        heading(flow, `payments-${scheduleIndex}`, schedule.label, { 'data-agreement-section': 'payments', 'data-payment-schedule': schedule.id });
        if (contract.template === 'hybered' && 'subtotal' in schedule && typeof schedule.subtotal === 'number') {
          paragraphs(flow, `payments-${scheduleIndex}-subtotal`, `القيمة المخصصة لهذه الأعمال: ${number(schedule.subtotal)} دينار عراقي. تطبق نسب هذا الجدول على هذه القيمة فقط.`, { 'data-payment-scope-subtotal': schedule.id, 'data-subtotal': schedule.subtotal });
        }
        schedule.stages.forEach((stage, stageIndex) => {
          const chunks = splitContractParagraph(stage.trigger);
          add(flow, `payment-${scheduleIndex}-${stageIndex}`, <section className={styles.table} data-contract-type-role="table" data-payment-stage={stage.id}>
            <dl className={styles.payment}><div><dt data-contract-type-role="metadata">الدفعة</dt><dd>{stage.label}</dd></div><div><dt data-contract-type-role="metadata">النسبة</dt><dd><bdi>{stage.percent}%</bdi></dd></div><div><dt data-contract-type-role="metadata">المبلغ — دينار عراقي</dt><dd><bdi>{number(stage.amount)}</bdi></dd></div><div className={styles.trigger}><dt data-contract-type-role="metadata">موعد الاستحقاق</dt><dd><p className={styles.tableParagraph} data-contract-type-role="table">{chunks[0] ?? ''}</p></dd></div></dl>
          </section>, `${stage.label} ${chunks[0] ?? ''}`, false, Math.ceil((chunks[0]?.length ?? 0) / 80) * 14 + 54);
          chunks.slice(1).forEach((chunk, part) => paragraphs(flow, `payment-${scheduleIndex}-${stageIndex}-continuation-${part}`, chunk, { 'data-payment-stage-continuation': stage.id }, false, true));
        });
      });
    }
    if (index === 3) {
      agreement2027ProductCards(products, capacity - 32).forEach((card, cardIndex) => {
        add(flow, `product-${cardIndex}-heading`, <h4 className={styles.productHeading} data-contract-type-role="heading" data-agreement-product={card.continuation ? undefined : card.product.id} data-agreement-product-continuation={card.continuation ? card.product.id : undefined} data-agreement-source-key={card.product.sourceKey} data-agreement-product-kind={card.product.kind}><bdi>{card.product.name}</bdi>{card.continuation && <span> — تابع</span>}</h4>, card.product.name, true, card.headingHeight + 6);
        card.rows.forEach((row, rowIndex) => paragraphs(flow, `product-${cardIndex}-row-${rowIndex}`, row, { 'data-agreement-product-text': card.product.id }));
      });
      heading(flow, 'specification-notes-heading', 'الاستثناءات وملاحظات القياس');
      agreement.specificationNotes.forEach((note, index) => paragraphs(flow, `specification-note-${index}`, note, { 'data-agreement-specification-note': index + 1 }, true));
    }
  });
  flow.push({ id: 'formal-signatures', node: <div className={styles.signature} style={{ height: signature.height / layout.pageSize.width * 100 + 'cqw' }} />, height: signature.height + 6, signature: true });

  heading(annex, 'annex-heading', 'ملحق رقم (1)', { 'data-agreement-section': 'annex' });
  paragraphs(annex, 'annex-intro', 'فيما يلي شروط جاهزية الموقع للقياسات التفصيلية والتركيب والتي يجب الالتزام بها من قبل الفريق الأول:');
  heading(annex, 'measurement-readiness-heading', 'شروط جاهزية الوحدة للقياسات التفصيلية');
  agreement.readiness.measurement.forEach((note, index) => paragraphs(annex, `measurement-readiness-${index}`, note, { 'data-agreement-readiness': 'measurement' }, true));
  heading(annex, 'installation-readiness-heading', 'شروط جاهزية الوحدة للتركيب');
  agreement.readiness.installation.forEach((note, index) => paragraphs(annex, `installation-readiness-${index}`, note, { 'data-agreement-readiness': 'installation' }, true));
  paragraphs(annex, 'annex-dates-intro', 'نرجو تحديد المواعيد المبينة أدناه، والتي تؤثر على جدولة المشروع لدى الفريق الثاني وبالتالي على مواعيد التركيب.');
  heading(annex, 'phase-dates-heading', 'المواعيد المطلوبة من العميل');
  fields.phases.forEach((phase, index) => {
    heading(annex, `phase-${index}-heading`, `المرحلة ${index + 1}`);
    paragraphs(annex, `phase-${index}-dates`, `اجتماع تحديد المتطلبات الفنية للمشروع: ${date(phase.technicalMeetingDate)}\nجاهزية الموقع لأخذ القياس التفصيلي: ${date(phase.measurementReadyDate)}\nجاهزية الموقع للتركيب: ${date(phase.installationReadyDate)}`, { 'data-agreement-phase': index + 1 }, false, true);
    paragraphs(annex, `phase-${index}-notes`, phase.notes, { 'data-agreement-phase-notes': index + 1 });
  });
  agreement.readiness.notes.forEach((note, index) => paragraphs(annex, `annex-note-${index}`, note, { 'data-agreement-readiness': 'notes' }, true));
  return { flow, annex };
}

export function TypesetCompactAgreement2027Document({ contract, products, renderHeader, renderFields, renderCoverChecks }: Props) {
  const agreement = contract.agreement2027!;
  const blocks = useMemo(() => contractBlocks(contract, products), [contract, products]);
  const measurePage = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const allBlocks = useMemo(() => [...blocks.flow, ...blocks.annex], [blocks]);
  useLayoutEffect(() => {
    const page = measurePage.current;
    if (!page) return;
    let active = true;
    const measure = () => {
      const width = page.getBoundingClientRect().width;
      if (!active || width <= 0) return;
      const result: Record<string, number> = {};
      page.querySelectorAll<HTMLElement>('[data-measure-block]').forEach(block => { result[block.dataset.measureBlock!] = block.getBoundingClientRect().height / width * layout.pageSize.width; });
      setHeights(previous => Object.keys(result).length === Object.keys(previous).length && Object.entries(result).every(([key, height]) => Math.abs(height - previous[key]) < 0.05) ? previous : result);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    if (page.firstElementChild) observer.observe(page.firstElementChild);
    void document.fonts.ready.then(measure);
    const beforePrint = () => flushSync(measure);
    window.addEventListener('beforeprint', beforePrint);
    return () => { active = false; observer.disconnect(); window.removeEventListener('beforeprint', beforePrint); };
  }, [allBlocks]);
  const paginate = (items: Block[]) => balancedAgreement2027Pages(items.map(block => ({ ...block, height: heights[block.id] ?? block.height })), capacity);
  const pages = [...paginate(blocks.flow).map(items => ({ kind: 'flow', items })), ...paginate(blocks.annex).map(items => ({ kind: 'annex', items }))];
  function artwork(asset: { file: string; screenFile: string }, signatureBand = false) {
    return <><img data-agreement-artwork="screen" className={`${signatureBand ? styles.signatureArtwork : sourceStyles.artwork} ${sourceStyles.screenArtwork}`} src={`/contracts/agreement-2027/${asset.screenFile}`} alt="" aria-hidden="true" decoding="sync" /><img data-agreement-artwork="print" className={`${signatureBand ? styles.signatureArtwork : sourceStyles.artwork} ${sourceStyles.printArtwork}`} src={`/contracts/agreement-2027/${asset.file}`} alt="" aria-hidden="true" decoding="sync" /></>;
  }
  const cover = layout.assets.find(asset => asset.page === 1)!;
  return <div lang="ar" dir="rtl" className={`${sourceStyles.document} ${styles.document}`} data-agreement-version={agreement.version} data-agreement-layout="source-pdf-2027" data-agreement-pagination="compact" data-agreement-typography="consistent" data-agreement-typesetting="uniform" data-source-document={agreement.sourceDocument}>
    <div ref={measurePage} aria-hidden="true" className={`${sourceStyles.page} ${styles.measurePage}`}><div className={styles.measurementContent} style={{ width: (content[2] - content[0]) / layout.pageSize.width * 100 + '%', marginLeft: content[0] / layout.pageSize.width * 100 + '%' }}>{allBlocks.map(block => <div key={block.id} className={`${styles.block}${block.joinNext ? ` ${styles.joinedBlock}` : ''}`} data-measure-block={block.id}>{measurementNode(block.node)}</div>)}</div></div>
    <section data-agreement-page={1} data-agreement-template-page={1} data-agreement-page-kind="handover" data-agreement-section="handover" aria-label="عقد اتفاق 2027 — الصفحة 1" className={sourceStyles.page}>{artwork(cover)}<div className={sourceStyles.transcript}>{cover.sourceText}</div>{renderHeader()}{renderFields(1)}{renderCoverChecks()}</section>
    {pages.map(({ kind, items }, pageIndex) => {
      const used = items.reduce((sum, block) => sum + block.height, 0);
      return <section key={`${kind}-${pageIndex}`} data-agreement-page={pageIndex + 2} data-agreement-page-kind={kind} data-agreement-page-used={used} data-agreement-page-capacity={capacity} data-agreement-section={kind === 'annex' ? 'annex' : undefined} aria-label={`عقد اتفاق 2027 — الصفحة ${pageIndex + 2}`} className={sourceStyles.page}>
        {artwork(layout.layout.compact.stationery)}{renderHeader()}
        <div className={styles.content} style={position(content)}>{items.map((block, index) => <div key={block.id} className={`${styles.block}${block.joinNext ? ` ${styles.joinedBlock}` : ''}`} data-agreement-band={block.id} data-agreement-band-kind={block.signature ? 'signatures' : 'typeset'} data-agreement-band-source-page={block.signature ? signature.sourcePage : undefined} data-agreement-band-source-rect={block.signature ? signature.rect.join(',') : undefined} data-agreement-band-top={content[1] + items.slice(0, index).reduce((sum, previous) => sum + previous.height, 0)} data-agreement-band-height={block.height}>{block.signature ? <div style={{ height: signature.height / layout.pageSize.width * 100 + 'cqw' }}>{artwork(signature, true)}</div> : block.node}</div>)}</div>
        {items.filter(block => block.signature).map(block => {
          const top = content[1] + items.slice(0, items.indexOf(block)).reduce((sum, previous) => sum + previous.height, 0);
          return <div key={block.id} className={sourceStyles.bandFields}>{renderFields(signature.sourcePage, signature.fieldKeys, top - signature.rect[1])}</div>;
        })}
      </section>;
    })}
  </div>;
}
