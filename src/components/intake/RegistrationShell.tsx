"use client";
import { NotificationCenter } from "@/components/notifications/NotificationCenter";

import { OutdoorWorkspaceNav } from '@/components/workflow/OutdoorWorkspaceNav';
import { useResource } from '@/components/workflow/ui';
import type { SalesWorkspaceData } from '@/lib/offline/types';
import { useRouter } from 'next/navigation';
import { MobileOutdoorProvider } from "@/components/workflow/MobileOutdoorContext";
import { SalesReminders } from "@/components/workflow/SalesReminders";
import { IndoorOnlineWorkspace } from "@/components/offline/IndoorOnlineWorkspace";
import { FieldLogoutButton } from "@/components/offline/FieldLogoutButton";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { AppRole } from "@/lib/auth/permissions";
import { canAccessRoute, canDownloadDesktopApp } from "@/lib/auth/permissions";
import { isFinanceRole } from '@/lib/auth/roles';
import { LanguageSwitcher } from "@/components/i18n/LanguageSwitcher";
import { useI18n } from "@/components/i18n/I18nProvider";

const links = [
  ["/dashboard", "Dashboard", "لوحة المتابعة"],
  ["/intake", "New project", "مشروع جديد"],
  ["/projects", "Projects", "المشاريع"],
  ["/signed-contracts", "Signed contracts", "العقود الموقعة"],
  ["/contract-sales", "Contract sales", "مبيعات العقود"],
  ["/mini-crm", "Follow-ups", "المتابعات"],
  ["/catalog", "Price catalog", "دليل الأسعار"],
  ["/skylight", "Skylight calculator", "حاسبة السكايلايت"],
  ["/engineering", "Engineering dashboard", "لوحة المهندس"],
  ["/hr", "Employees", "الموظفون"],
  ["/finance", "Finance", "المالية"],
  ["/exceptions", "Exceptions", "الاستثناءات"],
  ["/operations", "Operations", "العمليات"],
  ["/admin/activity-log", "Activity log", "سجل النشاط"],
];

function Brand({ small = false }: { small?: boolean }) {
 const { term } = useI18n();
  // The supplied brand asset is already an SVG.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/logos/AlumexLogo.svg" alt={term("Alumex")} className={`${small ? "h-20" : "h-36"} w-auto object-contain`} />;
}

function ordinaryLinkClick(event: MouseEvent<HTMLElement>, link: HTMLAnchorElement | null) {
  return !!link && !event.defaultPrevented && event.button === 0
    && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
    && (!link.target || link.target === '_self') && !link.hasAttribute('download');
}

export function RegistrationShell({ children, role, mobileOutdoor = false, userName }: { children: React.ReactNode; role: AppRole; mobileOutdoor?: boolean; userName?: string }) {
  const { locale, term } = useI18n();
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contractSalesGrant, setContractSalesGrant] = useState<{role: AppRole; allowed: boolean} | null>(null);
  const [exceptionsGrant, setExceptionsGrant] = useState<{role: AppRole; allowed: boolean} | null>(null);
  const menuLabel = locale === "ar" ? "القائمة الرئيسية" : "Main menu";

  useEffect(() => {
    if (!canAccessRoute('/exceptions', role)) return;
    const controller = new AbortController();
    void fetch('/api/finance/exceptions', { method: 'HEAD', cache: 'no-store', signal: controller.signal })
      .then(response => { if (!controller.signal.aborted) setExceptionsGrant({ role, allowed: response.ok }); })
      .catch(() => { if (!controller.signal.aborted) setExceptionsGrant({ role, allowed: false }); });
    return () => controller.abort();
  }, [role]);

  useEffect(() => {
    if (role !== 'Admin' && role !== 'Company Owner' && role !== 'Sales Director') return;
    const controller = new AbortController();
    void fetch('/api/contract-sales', { method: 'HEAD', cache: 'no-store', signal: controller.signal })
      .then(response => { if (!controller.signal.aborted) setContractSalesGrant({ role, allowed: response.ok }); })
      .catch(() => { if (!controller.signal.aborted) setContractSalesGrant({ role, allowed: false }); });
    return () => controller.abort();
  }, [role]);

  function closeMenu() {
    drawer.current?.close();
    setMenuOpen(false);
  }

  function navigation() {
    return <nav aria-label={menuLabel} className="space-y-1 px-4 py-5">
      {(mobileOutdoor ? [["/dashboard", "Measurement assignments", "مهام القياسات"], ["/intake", "New project", "مشروع جديد"], ["/project-log", "Project log", "سجل المشاريع"]] : links).filter(([href]) => canAccessRoute(href, role) && (href !== '/contract-sales' || contractSalesGrant?.role === role && contractSalesGrant.allowed) && (href !== '/exceptions' || exceptionsGrant?.role === role && exceptionsGrant.allowed)).map(([href, en, ar]) => {
        const active = pathname === href || (href === "/mini-crm" && /^\/projects\/[^/]+\/follow-ups$/.test(pathname)) || (href === "/projects" && /^\/(initial-measurements|quotation|contract)\//.test(pathname));
        return <Link key={href} href={href} onClick={event=>{if(ordinaryLinkClick(event,event.currentTarget))closeMenu();}} aria-current={active ? "page" : undefined}
          className={`flex min-h-12 items-center rounded-md border-s-4 px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${active ? "border-blue-600 bg-blue-50 text-blue-700" : "border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`}>
          {locale === "ar" ? ar : en}
        </Link>;
      })}
    </nav>;
  }

  function accountControls() {
    return <div className="mt-auto space-y-4 border-t border-slate-200 p-5">
      {canDownloadDesktopApp(role) && <Link href="/downloads/windows" prefetch={false} onClick={closeMenu} aria-current={pathname === '/downloads/windows' ? 'page' : undefined}
        className="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>
        {term('Download Windows app')}
      </Link>}
      <LanguageSwitcher />
      <FieldLogoutButton role={role} className="min-h-11 w-full rounded-md px-3 text-start text-sm text-slate-600 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-60" />
    </div>;
  }

  return (
    <MobileOutdoorProvider value={mobileOutdoor}><div className="min-h-dvh bg-white text-slate-900 sm:bg-slate-50">
      <aside aria-label={menuLabel} className="fixed inset-y-0 start-0 z-30 hidden w-64 flex-col overflow-y-auto border-e border-slate-200 bg-white lg:flex print:hidden">
        <div className="flex justify-center border-b border-slate-100 px-6 py-8"><Brand /></div>
        {navigation()}
        {accountControls()}
      </aside>

      <header className="flex h-28 items-center justify-between border-b border-slate-200 bg-white px-5 lg:hidden print:hidden">
        <Brand small />
        <div className="flex items-center gap-3">
        {role !== "Outdoor Sales" && (["Admin", "Sales Director", "CEO", "Company Owner", "Indoor Sales", "Sales Manager", "Project Engineer"].includes(role) || isFinanceRole(role)) && <NotificationCenter compact />}
        <button type="button" aria-label={menuLabel} aria-haspopup="dialog" aria-controls="workspace-menu" aria-expanded={menuOpen}
          onClick={() => { drawer.current?.showModal(); setMenuOpen(true); }}
          className="flex min-h-12 items-center gap-3 rounded-md border border-slate-200 px-4 text-sm font-semibold text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          {locale === "ar" ? "القائمة" : term("Menu")}
        </button>
        </div>
      </header>

      <dialog ref={drawer} id="workspace-menu" aria-label={menuLabel} onClose={() => setMenuOpen(false)}
        onClick={event => { if (event.target === event.currentTarget) closeMenu(); }}
        className="fixed inset-y-0 start-0 end-auto m-0 h-dvh max-h-none w-72 max-w-[85vw] border-0 bg-white p-0 max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:pb-[env(safe-area-inset-bottom,0px)] text-slate-900 shadow-xl backdrop:bg-slate-950/40 print:hidden">
        <div className="flex min-h-full flex-col">
          <div className="flex justify-end px-4 pt-4"><button type="button" onClick={closeMenu} aria-label={locale === "ar" ? "إغلاق القائمة" : "Close menu"} className="flex h-11 w-11 items-center justify-center rounded-md text-2xl text-slate-600 hover:bg-slate-100">×</button></div>
          <div className="flex justify-center border-b border-slate-100 px-6 pb-6"><Brand /></div>
          {navigation()}
          {accountControls()}
        </div>
      </dialog>

      <main className="min-w-0 lg:ps-64 print:ps-0">
        {role !== "Outdoor Sales" && (["Admin", "Sales Director", "CEO", "Company Owner", "Indoor Sales", "Sales Manager", "Project Engineer"].includes(role) || isFinanceRole(role)) && <div className="hidden border-b border-slate-200 bg-white lg:block print:hidden"><div className="mx-auto flex max-w-5xl justify-end px-8 py-3"><NotificationCenter compact /></div></div>}
        {userName && (
          <div className="border-b border-slate-200 bg-white print:hidden">
            <div className="mx-auto flex max-w-5xl flex-wrap items-baseline gap-x-2 gap-y-1 px-5 py-4 sm:px-8">
              <span className="text-sm text-slate-500">{locale === "ar" ? "تم تسجيل الدخول باسم" : "Signed in as"}</span>
              <bdi className="min-w-0 break-words text-base font-semibold text-slate-900 [overflow-wrap:anywhere]">{userName}</bdi>
            </div>
          </div>
        )}
        <IndoorOnlineWorkspace role={role}>{["Admin", "Sales Director", "CEO", "Company Owner", "Indoor Sales", "Sales Manager", "Outdoor Sales"].includes(role)&&<SalesReminders/>}{role==='Outdoor Sales'&&<OnlineOutdoorNavigation path={pathname}/>} {children}</IndoorOnlineWorkspace>
      </main>
    </div></MobileOutdoorProvider>
  );
}

function OnlineOutdoorNavigation({ path }: { path: string }) {
  const router = useRouter();
  const { data } = useResource<SalesWorkspaceData>('/api/workspace?view=dashboard');
  return <OutdoorWorkspaceNav state={data} path={path} onNavigate={next => router.push(next)}/>;
}
