'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { ContractSalesBranch, ContractSalesData, ContractSalesQuery } from '@/lib/reports/contractSales';
import { button, card, field, Notice, secondary, useResource, Workspace } from './ui';

const initialQuery: ContractSalesQuery = { from: null, to: null, branch: 'all', page: 1, pageSize: 50 };

export function ContractSalesWorkspace() {
  const { term, formatCurrency, formatNumber, formatDate, formatDateTime } = useI18n();
  const [query, setQuery] = useNavigationState<ContractSalesQuery>('contractSales.query',initialQuery);
  const [from, setFrom] = useNavigationState('contractSales.from','');
  const [to, setTo] = useNavigationState('contractSales.to','');
  const [filterError, setFilterError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const params = new URLSearchParams({ branch: query.branch, page: String(query.page), pageSize: String(query.pageSize) });
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  const { data, error, loading, reload } = useResource<ContractSalesData>(`/api/contract-sales?${params}`);
  // A failed authorization or refresh must not leave stale financial figures visible.
  const report = error ? null : data;

  async function refresh() {
    setRefreshing(true);
    try { await reload(); }
    finally { setRefreshing(false); }
  }

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (from && to && from > to) {
      setFilterError('The start date must be on or before the end date.');
      return;
    }
    setFilterError('');
    if ((from || null) === query.from && (to || null) === query.to && query.page === 1) {
      void refresh();
      return;
    }
    setQuery(current => ({ ...current, from: from || null, to: to || null, page: 1 }));
  }

  function allTime() {
    setFrom(''); setTo(''); setFilterError('');
    if (!query.from && !query.to && query.page === 1) void refresh();
    else setQuery(current => ({ ...current, from: null, to: null, page: 1 }));
  }

  function thisMonth() {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
    const year = parts.find(part => part.type === 'year')!.value;
    const month = parts.find(part => part.type === 'month')!.value;
    const start = `${year}-${month}-01`;
    const end = `${year}-${month}-${new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()}`;
    setFrom(start); setTo(end); setFilterError('');
    setQuery(current => ({ ...current, from: start, to: end, page: 1 }));
  }

  const dateLabel = (date: string | null, fallback: string) => date ? formatDate(`${date}T12:00:00+03:00`) : term(fallback);
  const excludedCount = report ? report.excluded.unassignedBranch + report.excluded.invalidAmount + report.excluded.unsupportedCurrency : 0;

  return <Workspace title="Contract sales" description="Rasafa and Karkh sales from signed contracts only." action={<button type="button" className={secondary} disabled={loading || refreshing} onClick={() => void refresh()}>{term(refreshing ? 'Refreshing report…' : 'Refresh report')}</button>}>
    <section className={`${card} mb-6`} aria-label={term('Signing date filters')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-semibold text-slate-950">{term('Signing date range')}</h2><p className="mt-1 text-sm text-slate-600">{term('Dates follow Baghdad time. Both boundary dates are included.')}</p></div>
        <div className="flex flex-wrap gap-2"><button type="button" className={secondary} disabled={loading || refreshing} onClick={allTime}>{term('All time')}</button><button type="button" className={secondary} disabled={loading || refreshing} onClick={thisMonth}>{term('This month')}</button></div>
      </div>
      <form onSubmit={applyDates} className="mt-4 grid items-end gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <label className="min-w-0 text-sm font-medium text-slate-700">{term('From date')}<input type="date" className={field} value={from} onChange={event => { setFrom(event.target.value); setFilterError(''); }}/></label>
        <label className="min-w-0 text-sm font-medium text-slate-700">{term('To date')}<input type="date" className={field} value={to} onChange={event => { setTo(event.target.value); setFilterError(''); }}/></label>
        <button type="submit" className={button} disabled={loading || refreshing}>{term('Apply dates')}</button>
      </form>
    </section>

    <Notice error={filterError || error}/>
    {error && <button type="button" className={`${secondary} mb-6`} disabled={refreshing} onClick={() => void refresh()}>{term('Retry')}</button>}
    {loading && <div className={card} role="status">{term('Loading contract sales…')}</div>}
    {!loading && report && <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
        <p data-contract-sales-period>{!report.filters.from && !report.filters.to ? term('All signed contracts') : term('Signing dates: {from} to {to}', { from: dateLabel(report.filters.from, 'Beginning'), to: dateLabel(report.filters.to, 'Present') })}</p>
        <span className="rounded-md bg-green-50 px-3 py-1 text-xs font-semibold text-green-800">{term('Signed contracts only')}</span>
      </div>
      <section data-contract-sales-summary aria-label={term('Signed sales summary')} className="mb-6 grid gap-4 xl:grid-cols-3">
        <article data-contract-sales-combined data-total={report.combined.total} data-count={report.combined.count} className="min-w-0 rounded-lg bg-blue-900 p-5 text-white sm:p-7">
          <h2 className="text-sm font-semibold">{term('Rasafa and Karkh total')}</h2>
          <p className="mt-3 break-words text-2xl font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]">{formatCurrency(report.combined.total)}</p>
          <p className="mt-3 text-sm text-blue-100">{term('{count} signed contracts', { count: formatNumber(report.combined.count) })}</p>
          <dl className="mt-5 border-t border-blue-700 pt-4"><dt className="text-xs text-blue-100">{term('Average contract value')}</dt><dd className="mt-1 break-words text-base font-semibold tabular-nums">{formatCurrency(report.combined.average)}</dd></dl>
        </article>
        {report.branches.map(branch => {
          const share = report.combined.total > 0 ? branch.total / report.combined.total * 100 : 0;
          return <article key={branch.branch} data-contract-sales-branch={branch.branch} data-total={branch.total} data-count={branch.count} className={`${card} min-w-0`}>
            <h2 className="text-sm font-semibold text-slate-700">{term(branch.branch)}</h2>
            <p className="mt-3 break-words text-2xl font-semibold leading-tight text-slate-950 tabular-nums [overflow-wrap:anywhere]">{formatCurrency(branch.total)}</p>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-sm text-slate-600"><span>{term('{count} signed contracts', { count: formatNumber(branch.count) })}</span><span>{term('{percent}% of total', { percent: formatNumber(share, 1) })}</span></div>
            <div aria-hidden="true" className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600" style={{ width: `${Math.min(100, Math.max(0, share))}%` }}/></div>
            <dl className="mt-5 border-t border-slate-100 pt-4"><dt className="text-xs text-slate-500">{term('Average contract value')}</dt><dd className="mt-1 break-words text-base font-semibold text-slate-900 tabular-nums">{formatCurrency(branch.average)}</dd></dl>
          </article>;
        })}
      </section>
      <p className="mb-6 text-sm leading-6 text-slate-600">{term('Values and issuing branches come from the signed contract. Quotations and unsigned contracts are excluded. Contracts transferred to Operations remain included.')}</p>

      {excludedCount > 0 && <section className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900" aria-label={term('Contracts needing review')}>
        <h2 className="font-semibold">{term('Contracts needing review')}</h2><p>{term('Some signed contracts are excluded from these IQD totals.')}</p>
        <ul className="mt-2 list-inside list-disc">
          {report.excluded.unassignedBranch > 0 && <li>{term('Missing saved branch: {count}', { count: formatNumber(report.excluded.unassignedBranch) })}</li>}
          {report.excluded.invalidAmount > 0 && <li>{term('Invalid contract value: {count}', { count: formatNumber(report.excluded.invalidAmount) })}</li>}
          {report.excluded.unsupportedCurrency > 0 && <li>{term('Other or missing currency: {count}', { count: formatNumber(report.excluded.unsupportedCurrency) })}</li>}
        </ul>
      </section>}

      <section className={card} aria-label={term('Signed contract sales')}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><h2 className="text-lg font-semibold text-slate-950">{term('Signed contracts')}</h2><p className="mt-1 text-sm text-slate-600" role="status">{term('Matching signed contracts: {count}', { count: formatNumber(report.pagination.total) })}</p></div>
          <label className="min-w-0 text-sm font-medium text-slate-700">{term('Contract list branch')}<select className={`${field} sm:min-w-52`} value={query.branch} onChange={event => setQuery(current => ({ ...current, branch: event.target.value as ContractSalesBranch | 'all', page: 1 }))}>
            <option value="all">{term('Rasafa and Karkh')}</option><option value="Rasafa">{term('Rasafa')}</option><option value="Karkh">{term('Karkh')}</option>
          </select></label>
        </div>
        {!report.records.length ? <p className="mt-6 rounded-md bg-slate-50 p-5 text-sm leading-6 text-slate-600">{term('No signed contracts match this date range and branch.')}</p> : <>
          <p className="mt-5 text-xs text-slate-500 md:hidden">{term('Scroll horizontally to view all contract details.')}</p>
          <div className="mt-3 overflow-x-auto rounded-md border border-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" role="region" aria-label={term('Signed contract sales table')} tabIndex={0}>
            <table className="w-full min-w-[740px] border-collapse text-start text-sm">
              <caption className="sr-only">{term('Signed contract sales')}</caption>
              <thead className="bg-slate-50 text-start text-xs font-semibold text-slate-600"><tr>{['Contract / project', 'Client name', 'Branch', 'Signed on', 'Contract value'].map(label => <th key={label} scope="col" className="px-4 py-3 text-start">{term(label)}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">{report.records.map(record => <tr key={record.projectId} data-contract-sales-row data-project-id={record.projectId} className="align-top">
                <th scope="row" className="max-w-72 px-4 py-4 text-start font-normal"><Link href={`/contract/${record.projectId}`} className="inline-flex min-h-11 items-center break-words font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"><bdi>{record.contractNumber || term('View contract')}</bdi></Link><p dir="auto" className="mt-1 break-words text-slate-900">{record.projectName || term('Not added')}</p><p className="mt-1 text-xs text-slate-500"><bdi>{record.projectNumber}</bdi></p></th>
                <td dir="auto" className="max-w-52 break-words px-4 py-4">{record.clientName || term('Not added')}</td>
                <td className="px-4 py-4"><span className="inline-block whitespace-nowrap rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800">{term(record.branch)}</span></td>
                <td className="whitespace-nowrap px-4 py-4 text-slate-600"><time dateTime={record.signedAt} dir="ltr">{formatDateTime(record.signedAt)}</time></td>
                <td className="whitespace-nowrap px-4 py-4 text-end font-semibold text-slate-950 tabular-nums">{formatCurrency(record.total)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </>}
        {report.pagination.pageCount > 1 && <nav aria-label={term('Contract sales pages')} className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button type="button" className={secondary} disabled={report.pagination.page <= 1} onClick={() => setQuery(current => ({ ...current, page: report.pagination.page - 1 }))}>{term('Previous')}</button>
          <p className="text-sm text-slate-600">{term('Page {page} of {pages}', { page: formatNumber(report.pagination.page), pages: formatNumber(report.pagination.pageCount) })}</p>
          <button type="button" className={secondary} disabled={report.pagination.page >= report.pagination.pageCount} onClick={() => setQuery(current => ({ ...current, page: report.pagination.page + 1 }))}>{term('Next')}</button>
        </nav>}
      </section>
    </>}
  </Workspace>;
}
