"use client";

import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { ContractSnapshot, SignedEvidence } from '@/lib/workflow/types';
import type { ContractPaymentStatus } from '@/lib/contracts/paymentReceipt';
import type { ContractDocumentRevision } from '@/lib/contracts/documentRevisions';
import { secondary } from './ui';
import styles from './FinanceContractPrint.module.css';

const SavedContract = lazy(() => import('@/components/contracts/SavedContractDocument').then(module => ({ default: module.SavedContractDocument })));
type ContractPrintData = { contract: ContractSnapshot; signedAt: string | null; evidence: SignedEvidence | null; payment?: ContractPaymentStatus; documentRevision?: ContractDocumentRevision | null };
type PrintRequest = ContractPrintData & { id: number };

class PrintBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function ReadyDocument({ request, onReady, onError }: { request: PrintRequest; onReady: (id: number) => void; onError: () => void }) {
  const documentRoot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const root = documentRoot.current;
        if (!root?.querySelector('.commercial-document')) throw new Error('The saved contract is not ready.');
        await document.fonts.ready;
        const images = Array.from(root.querySelectorAll('img'));
        await Promise.all(images.map(image => image.decode()));
        if (images.some(image => !image.complete || image.naturalWidth === 0)) throw new Error('Contract images did not load.');
        // Let font-dependent contract pagination and image layout finish before
        // the browser takes its print snapshot, including on narrow screens.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        if (active && root.isConnected) onReady(request.id);
      } catch {
        if (active) onError();
      }
    })();
    return () => { active = false; };
  }, [request, onReady, onError]);
  return <div ref={documentRoot}><SavedContract contract={request.contract} signedAt={request.signedAt} evidence={request.evidence} payment={request.payment} documentRevision={request.documentRevision}/></div>;
}

export function FinanceContractPrintButton({ contract, signedAt, evidence, payment, documentRevision, disabled = false, label = 'Print contract' }: ContractPrintData & { disabled?: boolean; label?: string }) {
  const { term, direction, locale } = useI18n();
  const [request, setRequest] = useState<PrintRequest | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const sequence = useRef(0);
  const activeRequest = useRef<number | null>(null);
  const preparingRef = useRef(false);
  const removeListeners = useRef<(() => void) | null>(null);

  const finish = useCallback(() => {
    removeListeners.current?.(); removeListeners.current = null;
    activeRequest.current = null; preparingRef.current = false;
    if (mounted.current) { setRequest(null); setPreparing(false); }
  }, []);
  const failed = useCallback(() => {
    finish();
    if (mounted.current) setError('Unable to prepare this document for printing.');
  }, [finish]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; activeRequest.current = null;
      removeListeners.current?.(); removeListeners.current = null;
    };
  }, []);

  const ready = useCallback((id: number) => {
    if (!mounted.current || activeRequest.current !== id) return;
    const media = window.matchMedia('print');
    const mediaChanged = (event: MediaQueryListEvent) => { if (!event.matches) finish(); };
    window.addEventListener('afterprint', finish);
    window.addEventListener('focus', finish);
    media.addEventListener('change', mediaChanged);
    removeListeners.current = () => {
      window.removeEventListener('afterprint', finish);
      window.removeEventListener('focus', finish);
      media.removeEventListener('change', mediaChanged);
    };
    try {
      window.print();
      // Some mobile browsers return before their print sheet closes. Restore
      // the control, but retain the isolated document until the sheet exits.
      preparingRef.current = false;
      if (mounted.current) setPreparing(false);
    } catch { failed(); }
  }, [finish, failed]);

  function print() {
    if (disabled || preparingRef.current) return;
    removeListeners.current?.(); removeListeners.current = null;
    const id = ++sequence.current;
    activeRequest.current = id; preparingRef.current = true;
    setError(''); setPreparing(true); setRequest({ id, contract, signedAt, evidence, payment, documentRevision });
  }

  return <>
    <button type="button" disabled={preparing || disabled} aria-busy={preparing || undefined} onClick={print} className={`${secondary} print:hidden`}>{term(preparing ? 'Preparing print…' : label)}</button>
    {error && <p role="alert" className="w-full text-sm text-red-800 print:hidden">{term(error)}</p>}
    {request && createPortal(<section className={`${styles.document} finance-contract-print-document`} data-finance-contract-print aria-hidden="true" dir={direction} lang={locale}>
      <PrintBoundary key={request.id} onError={failed}><Suspense fallback={null}><ReadyDocument request={request} onReady={ready} onError={failed}/></Suspense></PrintBoundary>
    </section>, document.body)}
  </>;
}
