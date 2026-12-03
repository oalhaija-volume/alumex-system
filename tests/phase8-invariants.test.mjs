import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../src/app/', import.meta.url);
function files(dir, prefix='') {
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry => entry.isDirectory()
  ? files(new URL(`${entry.name}/`,dir),`${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]);
}
test('only approved rebuilt workflow pages exist', () => {
 assert.deepEqual(files(root).filter(p=>p.endsWith('/page.tsx') || p==='page.tsx').sort(),
  ['admin/activity-log/page.tsx','catalog/page.tsx','contract-sales/page.tsx','contract/[projectId]/page.tsx','dashboard/page.tsx','downloads/windows/page.tsx','finance/page.tsx','hr/page.tsx','initial-measurements/[projectId]/page.tsx','intake/page.tsx','login/page.tsx','mini-crm/page.tsx','mobile-required/page.tsx','offline/page.tsx','operations/page.tsx','page.tsx','project-log/page.tsx','projects/[projectId]/follow-ups/page.tsx','projects/[projectId]/page.tsx','projects/page.tsx','quotation/[projectId]/page.tsx','signed-contracts/page.tsx','skylight/page.tsx','unauthorized/page.tsx']);
});
test('only the approved rebuilt APIs exist; legacy workflow endpoints stay absent', () => {
 assert.deepEqual(files(new URL('api/',root)).filter(p=>p.endsWith('route.ts')).sort(),
  ['admin/activity-log/route.ts','admin/users/route.ts','auth/bootstrap-profile/route.ts','auth/resolve-login/route.ts','catalog/route.ts','contract-sales/route.ts','curtain-wall-capture/[projectId]/[openingId]/route.ts','dashboard/route.ts','desktop/download/route.ts','finance/route.ts','initial-measurements/[projectId]/route.ts','location-search/route.ts','measurement-reports/[projectId]/route.ts','notifications/route.ts','offline/quotations/route.ts','offline/route.ts','operations/route.ts','outdoor-sales-coverage/route.ts','projects/[projectId]/client/route.ts','projects/[projectId]/contract-revisions/route.ts','projects/[projectId]/follow-ups/route.ts','projects/[projectId]/indoor-sales/route.ts','projects/[projectId]/route.ts','sales-flow/[projectId]/route.ts','sales-intake/route.ts','shared-quotations/route.ts','signed-contracts/route.ts','skylight-capture/[projectId]/[openingId]/route.ts','workspace/route.ts']);
});
