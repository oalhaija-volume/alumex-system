'use client';

import { useState, type FormEvent } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { api, button, card, field, secondary, useResource, Workspace } from '@/components/workflow/ui';
import { ChatMessages } from './ChatMessages';
import type { ChatContact, ChatMessage } from './types';

type Conversation = { id: string; participants: ChatContact[]; last_message_at: string | null };
type MonitorList = { conversations: Conversation[]; hasMore: boolean };
type History = { messages: ChatMessage[]; hasMore: boolean };
type Settings = {
  employees: ChatContact[];
  contacts: { user_low: string; user_high: string }[];
  monitors: { user_id: string }[];
  limits: { fileBytes: number; voiceBytes: number; voiceSeconds: number };
};

const copy = {
  en: {
    title: 'Employee chat administration', description: 'Review company communications and manage contact permissions.',
    monitoring: 'Conversation monitoring', settings: 'Contact permissions & settings',
    readonly: 'Read-only monitoring. Reviews are audited and do not change employee read receipts.',
    search: 'Employee name', from: 'From date', to: 'Through date', filter: 'Search',
    loading: 'Loading…', failed: 'Unable to load chat. Try again.', retry: 'Try again',
    empty: 'No conversations match. Try another employee or a wider date range.',
    select: 'Choose a conversation to review its saved history.', older: 'Load older messages',
    more: 'More conversations', previous: 'Previous page', emptyHistory: 'No messages in this date range.',
    support: 'Admin support chat is automatic in both directions. Active Admin accounts and employees can contact each other without contact setup.',
    mutual: 'Additional employee-to-employee permissions are mutual. Revoking a pair blocks new messages between those employees and retains existing history. Company Owner accounts remain hidden.',
    first: 'First employee', second: 'Second employee', choose: 'Choose an employee', allow: 'Allow contact', revoke: 'Revoke contact',
    noContacts: 'No additional employee pairs are enabled. Admin support is already available.', contacts: 'Additional employee contact pairs',
    monitors: 'Monitoring permission', monitorHelp: 'Selected employees can review every conversation and attachment. They do not become participants. Only active Admin accounts can change these settings.',
    limits: 'Upload and recording limits', fileLimit: 'PDF / JPEG limit (KiB)', voiceLimit: 'Voice-note limit (KiB)', duration: 'Voice-note duration (seconds)', save: 'Save limits',
    limitHelp: '1 KiB = 1,024 bytes. Maximum upload size: 3,584 KiB (3.5 MiB); maximum voice duration: 300 seconds. Existing attachments remain readable.',
    saved: 'Settings saved.', working: 'Saving…', cleanup: 'Clean up orphaned uploads', cleanupHelp: 'Remove only unlinked uploads older than 24 hours, up to 50 per run. Saved conversation attachments are retained.', cleanupDone: 'Orphan cleanup completed.', unknown: 'Employee unavailable',
  },
  ar: {
    title: 'إدارة محادثات الموظفين', description: 'مراجعة اتصالات الشركة وإدارة صلاحيات التواصل.',
    monitoring: 'مراقبة المحادثات', settings: 'صلاحيات التواصل والإعدادات',
    readonly: 'المراقبة للقراءة فقط. تُسجّل المراجعات في سجل التدقيق ولا تتغير إشعارات قراءة الموظفين.',
    search: 'اسم الموظف', from: 'من تاريخ', to: 'حتى تاريخ', filter: 'بحث',
    loading: 'جارٍ التحميل…', failed: 'تعذر تحميل المحادثات. حاول مجدداً.', retry: 'إعادة المحاولة',
    empty: 'لا توجد محادثات مطابقة. جرّب موظفاً آخر أو نطاق تواريخ أوسع.',
    select: 'اختر محادثة لمراجعة سجلها المحفوظ.', older: 'تحميل رسائل أقدم',
    more: 'محادثات إضافية', previous: 'الصفحة السابقة', emptyHistory: 'لا توجد رسائل ضمن نطاق التواريخ.',
    support: 'محادثة الدعم مع مسؤول النظام متاحة تلقائياً في الاتجاهين. يمكن لمسؤولي النظام والموظفين ذوي الحسابات النشطة التواصل دون إعداد جهات اتصال.',
    mutual: 'صلاحيات التواصل الإضافية بين الموظفين متبادلة. إلغاء الصلاحية يمنع الرسائل الجديدة بين الموظفين مع الاحتفاظ بالسجل السابق. تبقى حسابات مالك الشركة مخفية.',
    first: 'الموظف الأول', second: 'الموظف الثاني', choose: 'اختر موظفاً', allow: 'السماح بالتواصل', revoke: 'إلغاء التواصل',
    noContacts: 'لم يتم تفعيل تواصل إضافي بين الموظفين. محادثة الدعم مع مسؤول النظام متاحة بالفعل.', contacts: 'جهات التواصل الإضافية بين الموظفين',
    monitors: 'صلاحية مراقبة المحادثات', monitorHelp: 'يمكن للموظفين المحددين مراجعة جميع المحادثات والمرفقات دون الانضمام إليها. يمكن لحسابات المدير النشطة فقط تغيير هذه الإعدادات.',
    limits: 'حدود الرفع والتسجيل', fileLimit: 'حد PDF / JPEG (KiB)', voiceLimit: 'حد التسجيل الصوتي (KiB)', duration: 'مدة التسجيل الصوتي (بالثواني)', save: 'حفظ الحدود',
    limitHelp: 'كل KiB يساوي 1,024 بايت. الحد الأقصى للرفع 3,584 KiB ‏(3.5 MiB)، وللتسجيل 300 ثانية. تبقى المرفقات السابقة متاحة للقراءة.',
    saved: 'تم حفظ الإعدادات.', working: 'جارٍ الحفظ…', cleanup: 'تنظيف الملفات غير المرتبطة', cleanupHelp: 'إزالة الملفات غير المرتبطة برسالة فقط بعد مرور 24 ساعة، حتى 50 ملفاً في كل مرة. تُحفظ مرفقات المحادثات.', cleanupDone: 'اكتمل تنظيف الملفات غير المرتبطة.', unknown: 'الموظف غير متاح',
  },
};

function useCopy() {
  const { locale } = useI18n();
  return copy[locale === 'ar' ? 'ar' : 'en'];
}

function ErrorNotice({ error, retry }: { error: string; retry: () => void }) {
  const text = useCopy();
  const { errorMessage } = useI18n();
  return <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
    <p>{errorMessage(error || text.failed)}</p>
    <button type="button" className={`${secondary} mt-3`} onClick={retry}>{text.retry}</button>
  </div>;
}

export function ChatAdministration({ canMonitor, canManage }: { canMonitor: boolean; canManage: boolean }) {
  const text = useCopy();
  const [tab, setTab] = useState<'monitoring' | 'settings'>(canMonitor ? 'monitoring' : 'settings');
  return <Workspace title={text.title} description={text.description}>
    <div className="mb-6 flex flex-wrap gap-3" aria-label={text.title}>
      {canMonitor && <button type="button" className={tab === 'monitoring' ? button : secondary} aria-pressed={tab === 'monitoring'} onClick={() => setTab('monitoring')}>{text.monitoring}</button>}
      {canManage && <button type="button" className={tab === 'settings' ? button : secondary} aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>{text.settings}</button>}
    </div>
    {tab === 'monitoring' && canMonitor && <Monitoring/>}
    {tab === 'settings' && canManage && <ContactSettings/>}
  </Workspace>;
}

function Monitoring() {
  const text = useCopy();
  const { formatDateTime } = useI18n();
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filters, setFilters] = useState('');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const { data, error, loading, reload } = useResource<MonitorList>(`/api/chat/monitor?${filters}&offset=${offset}`);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (search.trim()) params.set('q', search.trim());
    // Date inputs represent the viewer's local calendar days; the upper bound is exclusive.
    if (from) params.set('from', new Date(`${from}T00:00:00`).toISOString());
    if (to) {
      const end = new Date(`${to}T00:00:00`);
      end.setDate(end.getDate() + 1);
      params.set('to', end.toISOString());
    }
    setFilters(params.toString()); setOffset(0); setSelected(null);
  }

  return <div className="space-y-5">
    <p className="rounded-md border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900">{text.readonly}</p>
    <form onSubmit={submit} className={`${card} grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-4`}>
      <label className="min-w-0 text-sm font-medium">{text.search}<input type="search" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} className={field}/></label>
      <label className="min-w-0 text-sm font-medium">{text.from}<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} className={field}/></label>
      <label className="min-w-0 text-sm font-medium">{text.to}<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} className={field}/></label>
      <button type="submit" className={button}>{text.filter}</button>
    </form>
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.3fr)]">
      <section aria-label={text.monitoring} className={`${card} min-w-0 space-y-3`}>
        {loading && <p role="status" className="text-sm text-slate-600">{text.loading}</p>}
        {error && <ErrorNotice error={error} retry={reload}/>}
        {data && !data.conversations.length && <p className="text-sm leading-6 text-slate-600">{text.empty}</p>}
        {data?.conversations.map(conversation => <button type="button" key={conversation.id} aria-pressed={selected?.id === conversation.id}
          className={`min-h-14 w-full rounded-md border p-3 text-start focus-visible:outline-2 focus-visible:outline-blue-600 ${selected?.id === conversation.id ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'}`}
          onClick={() => setSelected(conversation)}>
          <span className="block break-words text-sm font-semibold [overflow-wrap:anywhere]">{conversation.participants.map(person => person.full_name || text.unknown).join(' · ')}</span>
          {conversation.last_message_at && <time dateTime={conversation.last_message_at} className="mt-2 block text-xs text-slate-600">{formatDateTime(conversation.last_message_at)}</time>}
        </button>)}
        <div className="flex flex-wrap gap-2">
          {offset > 0 && <button type="button" onClick={() => setOffset(value => Math.max(0, value - 40))} className={secondary}>{text.previous}</button>}
          {data?.hasMore && <button type="button" onClick={() => setOffset(value => value + 40)} className={secondary}>{text.more}</button>}
        </div>
      </section>
      <section className={`${card} min-w-0`} aria-label={text.monitoring}>
        {selected ? <MonitoredHistory key={`${selected.id}:${filters}`} conversation={selected} filters={filters}/> : <p className="text-sm leading-6 text-slate-600">{text.select}</p>}
      </section>
    </div>
  </div>;
}

function MonitoredHistory({ conversation, filters }: { conversation: Conversation; filters: string }) {
  const text = useCopy();
  const { errorMessage } = useI18n();
  const base = `/api/chat/monitor/${conversation.id}?${filters}`;
  const { data, error, loading, reload } = useResource<History>(base);
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [olderError, setOlderError] = useState('');
  const messages = [...new Map([...older, ...(data?.messages ?? [])].map(message => [message.id, message])).values()].sort((a, b) => a.seq - b.seq);

  async function loadOlder() {
    if (busy || !messages.length) return;
    setBusy(true); setOlderError('');
    try {
      const result = await api<History>(`${base}&before=${messages[0].seq}`);
      setOlder(value => [...result.messages, ...value]); setHasOlder(result.hasMore);
    } catch (cause) {
      setOlderError(cause instanceof Error ? cause.message : text.failed);
    } finally { setBusy(false); }
  }

  return <>
    <h2 className="mb-4 break-words text-base font-semibold [overflow-wrap:anywhere]">{conversation.participants.map(person => person.full_name || text.unknown).join(' · ')}</h2>
    {loading && <p role="status" className="text-sm text-slate-600">{text.loading}</p>}
    {error && <ErrorNotice error={error} retry={reload}/>}
    {data && !(messages.length) && <p className="text-sm text-slate-600">{text.emptyHistory}</p>}
    {(hasOlder ?? data?.hasMore) && <button type="button" className={`${secondary} mb-4`} disabled={busy} onClick={loadOlder}>{busy ? text.loading : text.older}</button>}
    {olderError && <p role="alert" className="mb-3 text-sm text-red-700">{errorMessage(olderError)}</p>}
    <div className="max-h-[65dvh] min-w-0 overflow-y-auto overscroll-contain">
      <ChatMessages messages={messages} monitor senderNames={Object.fromEntries(conversation.participants.map(person => [person.id, person.full_name || text.unknown]))}/>
    </div>
  </>;
}

function ContactSettings() {
  const text = useCopy();
  const { errorMessage, term } = useI18n();
  const { data, setData, error, loading, reload } = useResource<Settings>('/api/chat/admin');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');

  async function update(body: Record<string, unknown>, cleanup = false) {
    if (busy) return;
    setBusy(true); setActionError(''); setNotice('');
    const previous = data;
    if (body.action === 'monitor') setData(current => current ? { ...current, monitors: body.allowed
      ? [...current.monitors.filter(item => item.user_id !== body.userId), { user_id: String(body.userId) }]
      : current.monitors.filter(item => item.user_id !== body.userId) } : current);
    try {
      await api(cleanup ? '/api/chat/admin/cleanup' : '/api/chat/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      await reload(); setNotice(cleanup ? text.cleanupDone : text.saved);
    } catch (cause) {
      if (body.action === 'monitor') setData(previous);
      setActionError(cause instanceof Error ? cause.message : text.failed);
    } finally { setBusy(false); }
  }

  if (loading && !data) return <p role="status">{text.loading}</p>;
  if (error && !data) return <ErrorNotice error={error} retry={reload}/>;
  if (!data) return null;
  const employees = data.employees.filter(person => person.role !== 'Company Owner');
  const pairEmployees = employees.filter(person => person.role !== 'Admin');
  const pairEmployeeIds = new Set(pairEmployees.map(person => person.id));
  const manualContacts = data.contacts.filter(pair => pairEmployeeIds.has(pair.user_low) && pairEmployeeIds.has(pair.user_high));
  const names = new Map(employees.map(person => [person.id, person.full_name || person.id]));
  return <div className="space-y-5">
    <div className="rounded-md border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900"><p className="font-semibold">{text.support}</p><p className="mt-2">{text.mutual}</p></div>
    {actionError && <p role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-700">{errorMessage(actionError)}</p>}
    {notice && <p role="status" className="rounded-md bg-green-50 p-4 text-sm text-green-800">{notice}</p>}
    <section className={`${card} space-y-5`}>
      <h2 className="text-lg font-semibold">{text.contacts}</h2>
      <form className="grid items-end gap-4 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void update({ action: 'contact', firstId: first, secondId: second, allowed: true }); }}>
        <div className="min-w-0 text-sm font-medium"><label htmlFor="chat-contact-first">{text.first}</label><select id="chat-contact-first" required value={first} onChange={event => { setFirst(event.target.value); if (event.target.value === second) setSecond(''); }} className={field}>
          <option value="">{text.choose}</option>{pairEmployees.map(person => <option key={person.id} value={person.id}>{person.full_name || person.id} · {term(person.role)}</option>)}
        </select></div>
        <div className="min-w-0 text-sm font-medium"><label htmlFor="chat-contact-second">{text.second}</label><select id="chat-contact-second" required value={second} onChange={event => setSecond(event.target.value)} className={field}>
          <option value="">{text.choose}</option>{pairEmployees.filter(person => person.id !== first).map(person => <option key={person.id} value={person.id}>{person.full_name || person.id} · {term(person.role)}</option>)}
        </select></div>
        <button type="submit" disabled={busy || !first || !second || first === second} className={`${button} sm:col-span-2 sm:justify-self-start`}>{busy ? text.working : text.allow}</button>
      </form>
      {!manualContacts.length && <p className="text-sm text-slate-600">{text.noContacts}</p>}
      <ul className="space-y-3">{manualContacts.map(pair => <li key={`${pair.user_low}:${pair.user_high}`} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <span className="min-w-0 break-words text-sm [overflow-wrap:anywhere]">{names.get(pair.user_low) || text.unknown} · {names.get(pair.user_high) || text.unknown}</span>
        <button type="button" disabled={busy} className={secondary} onClick={() => void update({ action: 'contact', firstId: pair.user_low, secondId: pair.user_high, allowed: false })}>{text.revoke}</button>
      </li>)}</ul>
    </section>
    <section className={`${card} space-y-4`}>
      <h2 className="text-lg font-semibold">{text.monitors}</h2><p className="text-sm leading-6 text-slate-600">{text.monitorHelp}</p>
      <div className="grid gap-2 sm:grid-cols-2">{employees.map(person => <label key={person.id} className="flex min-h-12 min-w-0 cursor-pointer items-center gap-3 rounded-md border border-slate-200 p-3 text-sm">
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-blue-600" disabled={busy} checked={data.monitors.some(monitor => monitor.user_id === person.id)} onChange={event => void update({ action: 'monitor', userId: person.id, allowed: event.target.checked })}/>
        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{person.full_name || person.id}<span className="mt-1 block text-xs text-slate-600">{term(person.role)}</span></span>
      </label>)}</div>
    </section>
    <Limits key={`${data.limits.fileBytes}:${data.limits.voiceBytes}:${data.limits.voiceSeconds}`} limits={data.limits} busy={busy} update={update}/>
    <section className={`${card} space-y-3`}><p className="text-sm leading-6 text-slate-600">{text.cleanupHelp}</p><button type="button" className={secondary} disabled={busy} onClick={() => void update({}, true)}>{text.cleanup}</button></section>
  </div>;
}

function Limits({ limits, busy, update }: { limits: Settings['limits']; busy: boolean; update: (body: Record<string, unknown>) => Promise<void> }) {
  const text = useCopy();
  const [fileKiB, setFileKiB] = useState(Math.floor(limits.fileBytes / 1024));
  const [voiceKiB, setVoiceKiB] = useState(Math.floor(limits.voiceBytes / 1024));
  const [seconds, setSeconds] = useState(limits.voiceSeconds);
  return <form className={`${card} space-y-4`} onSubmit={event => { event.preventDefault(); void update({ action: 'limits', fileBytes: fileKiB * 1024, voiceBytes: voiceKiB * 1024, voiceSeconds: seconds }); }}>
    <h2 className="text-lg font-semibold">{text.limits}</h2>
    <p className="text-sm leading-6 text-slate-600">{text.limitHelp}</p>
    <div className="grid gap-4 sm:grid-cols-3">
      <label className="min-w-0 text-sm font-medium">{text.fileLimit}<input required type="number" min={1} max={3584} step={1} className={field} value={fileKiB} onChange={event => setFileKiB(event.target.valueAsNumber)}/></label>
      <label className="min-w-0 text-sm font-medium">{text.voiceLimit}<input required type="number" min={1} max={3584} step={1} className={field} value={voiceKiB} onChange={event => setVoiceKiB(event.target.valueAsNumber)}/></label>
      <label className="min-w-0 text-sm font-medium">{text.duration}<input required type="number" min={1} max={300} step={1} className={field} value={seconds} onChange={event => setSeconds(event.target.valueAsNumber)}/></label>
    </div>
    <button type="submit" disabled={busy} className={button}>{busy ? text.working : text.save}</button>
  </form>;
}
