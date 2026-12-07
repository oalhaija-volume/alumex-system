import type { AppRole } from "@/lib/auth/roles";
import { canViewSalesPrices, financeAccessRoles, financeExceptionAccessRoles, isFinanceRole } from "@/lib/auth/roles";
import type { EmployeePageAccess } from "@/lib/auth/pageAccess";
export type { AppRole };
export function canAccessFinance(role: string | null | undefined) {
 return financeAccessRoles.some(value => value === role);
}
export function canAccessExceptions(role: string | null | undefined) {
 return financeExceptionAccessRoles.some(value => value === role);
}
const registrationRoles: readonly AppRole[] = ["Admin", "Sales Director", "CEO", "Company Owner", "Indoor Sales", "Sales Manager", "Outdoor Sales"];
export const leadershipRoles = ['Admin', 'CEO', 'Sales Director', 'Company Owner'] as const;
export const catalogRoles = [...leadershipRoles, 'Sales Manager'] as const;
export function canEditCatalogPrices(role: string | null | undefined, accessRows: Array<Pick<EmployeePageAccess, 'route_path' | 'can_access'>> = []) {
 return role === 'Admin' || (role === 'Sales Manager' && accessRows.some(access => access.route_path === '/catalog' && access.can_access === true));
}
export function isLeadershipRole(role: string | null | undefined) {
 return leadershipRoles.some(value => value === role);
}
export const projectOverviewRoles = [...leadershipRoles, 'Branch Manager'] as const;
export function canViewProjectOverview(role: string | null | undefined) {
 return projectOverviewRoles.some(value => value === role);
}
export function canViewProjectCommercialDocuments(role: AppRole | null) {
 return role === 'Branch Manager' || canViewSalesPrices(role);
}
export const quotationRoles = [...leadershipRoles, 'Indoor Sales', 'Sales Manager'] as const;
export const desktopDownloadRoles = [...leadershipRoles, 'Indoor Sales', 'Sales Manager'] as const;
export function canDownloadDesktopApp(role: string | null | undefined) {
 return desktopDownloadRoles.some(value => value === role);
}
export function canPrepareQuotation(role: string | null | undefined) {
 return quotationRoles.some(value => value === role);
}
export const crmRoles = [...leadershipRoles, 'Indoor Sales', 'Sales Manager'] as const;
export function canAccessCRM(role: string | null | undefined) {
 return (role === 'Indoor Sales' || role === 'Sales Manager') || isLeadershipRole(role);
}
export function isCRMRoute(pathname: string) {
 return pathname === '/mini-crm' || /^\/projects\/[0-9a-f-]{36}\/follow-ups$/i.test(pathname);
}
export function defaultRouteForRole(role: AppRole | null) {
 if(isFinanceRole(role))return '/finance';
 return role ? "/dashboard" : "/unauthorized";
}
export function canAccessRoute(pathname: string, role: AppRole | null) {
 if(!role)return false;
 if(pathname === '/exceptions')return canAccessExceptions(role);
 if(pathname === '/contract-sales')return role === 'Admin' || role === 'Company Owner' || role === 'Sales Director' || role === 'CFO';
 if(isFinanceRole(role))return pathname === '/finance';
 if(pathname === '/finance')return canAccessFinance(role);
 if(pathname === '/admin/activity-log')return role === 'Admin';
 if(pathname === "/" || pathname === "/dashboard")return true;
 if(pathname === '/skylight')return role === 'Project Engineer' || canPrepareQuotation(role);
 if(pathname === '/engineering')return role === 'Project Engineer' || ['Admin','Sales Director','Company Owner'].includes(role);
 if(pathname === '/downloads/windows')return canDownloadDesktopApp(role);
 if(pathname === "/project-log")return role === 'Outdoor Sales';
 if(pathname === '/signed-contracts')return canPrepareQuotation(role);
 if(/^\/projects\/[0-9a-f-]{36}$/i.test(pathname))return canViewProjectOverview(role);
 if(/^\/(quotation|contract)\/[0-9a-f-]{36}$/i.test(pathname))return canPrepareQuotation(role);
 if(isCRMRoute(pathname))return canAccessCRM(role);
 if(pathname === "/hr")return isLeadershipRole(role) || role === "HR";
 if(pathname === "/catalog")return isLeadershipRole(role);
 if(pathname === "/operations" || /^\/operations\/[0-9a-f-]{36}$/i.test(pathname))return isLeadershipRole(role) || ["Operations Manager","Project Manager"].includes(role);
 return registrationRoles.includes(role) && (/^\/projects\/[0-9a-f-]{36}\/follow-ups$/i.test(pathname) || ["/", "/dashboard", "/intake", "/projects", "/mini-crm"].includes(pathname) || /^\/(initial-measurements|quotation|contract)\/[0-9a-f-]{36}$/i.test(pathname));
}
export function canAccessRouteWithOverrides(pathname: string, role: AppRole | null, accessRows: Array<Pick<EmployeePageAccess, "route_path" | "can_access">>) {
  if (isFinanceRole(role)) return canAccessRoute(pathname, role);
  if (pathname === '/catalog' && canEditCatalogPrices(role, accessRows)) return true;
  return canAccessRoute(pathname, role);
}
