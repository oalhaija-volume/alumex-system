export const activeNavigationHrefs = ["/dashboard","/engineering","/intake","/project-log","/projects","/signed-contracts","/contract-sales","/mini-crm","/catalog","/hr","/finance","/exceptions","/operations","/admin/activity-log"] as const;
export const postOperationsWorkflowEnabled = false;
export function isActiveSystemRoute(pathname: string) {
 return (pathname === '/downloads/windows' || /^\/projects\/[0-9a-f-]{36}(?:\/follow-ups)?$/i.test(pathname) || ["/","/unauthorized",...activeNavigationHrefs].includes(pathname) || /^\/(initial-measurements|quotation|contract|operations)\/[0-9a-f-]{36}$/i.test(pathname));
}
