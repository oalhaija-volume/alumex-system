import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { translateTerm } from '../../src/lib/i18nFormatting';
import type { SkylightProjectQuotation } from '../../src/lib/skylight-workflow/types';

// Browser connector tools are unavailable. Render the real page while isolating
// business APIs; this never reads or mutates a live project or engineer account.
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const quotationPath = `/skylight?projectId=${projectId}&view=quotation`;
const timestamp = '2026-12-08T09:00:00.000Z';

function quotation(): SkylightProjectQuotation {
  const opening = { floor: 'Roof', width: 400, height: 300, quantity: 1, opening_type: 'Skylight', opening_direction: null };
  return {
    reference: 'SQ-PRJ-SKYLIGHT-0100', issuedAt: timestamp, workflowRevision: 7,
    project: { id: projectId, name: 'Atrium project', number: 'PRJ-SKYLIGHT-0100', address: 'Baghdad', branch: 'Karkh' },
    client: { name: 'Quotation client', mobile: '07000000000' },
    items: [
      { calculationId: 'calculation-east', calculationRevision: 3, requestCycle: 1, opening: { ...opening, id: 'completed-east', room: 'East atrium', quantity: 2 }, status: 'completed', unitPriceIqd: 1_250_000, totalIqd: 2_500_000, completedAt: timestamp },
      { calculationId: 'calculation-west', calculationRevision: 2, requestCycle: 1, opening: { ...opening, id: 'completed-west', room: 'West atrium' }, status: 'completed', unitPriceIqd: 2_000_000, totalIqd: 2_000_000, completedAt: timestamp },
      { calculationId: 'calculation-roof', calculationRevision: 1, requestCycle: 1, opening: { ...opening, id: 'pending-roof', room: 'Staircase' }, status: 'draft', unitPriceIqd: null, totalIqd: null, completedAt: null },
    ], pricedTotalIqd: 4_500_000, hasPendingPrices: true,
  };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: the standalone skylight quotation prices only skylights and prints only customer document content`, async ({ page }) => {
  let current = quotation();
  const pageErrors: string[] = [], unexpected: string[] = [];
  const term = (value: string) => translateTerm(locale, value);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(locale => localStorage.setItem('alumex_locale', locale), locale);
  await page.route('**/api/**', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === '/api/chat' && request.method() === 'GET') {
      return route.fulfill({ status: 403, json: { error: 'Chat is unavailable in the quotation fixture.' } });
    }
    if (url.pathname === '/api/skylight-calculations' && request.method() === 'GET'
      && url.searchParams.get('view') === 'quotation' && url.searchParams.get('projectId') === projectId) {
      return route.fulfill({ json: current });
    }
    if (url.pathname === `/api/projects/${projectId}/files` && request.method() === 'GET') {
      return route.fulfill({ json: { files: [], canUpload: false, maxBytes: 26_214_400 } });
    }
    unexpected.push(`${request.method()} ${url.pathname}`);
    return route.fulfill({ status: 404, json: { error: 'Unexpected business API blocked by fixture.' } });
  });
  await page.goto(quotationPath);
  const paper = page.locator('.commercial-document');
  await expect(paper).toBeVisible();
  await expect(paper).toHaveAttribute('lang', locale);
  await expect(paper).toContainText('SQ-PRJ-SKYLIGHT-0100');
  await expect(paper).toContainText('08/12/2026');
  await expect(paper).toContainText('Quotation client');
  await expect(paper).toContainText('Atrium project');
  await expect(paper.locator('[data-skylight-opening]')).toHaveCount(3);
  await expect(paper.locator('[data-skylight-opening="completed-east"]')).toContainText('1,250,000');
  await expect(paper.locator('[data-skylight-opening="completed-east"]')).toContainText('2,500,000');
  await expect(paper.locator('[data-skylight-opening="pending-roof"]')).toContainText('TBD');
  await expect(paper.locator('[data-skylight-total]')).toContainText('4,500,000');
  await expect(paper.locator('[data-skylight-total]')).toContainText(term('Priced skylight total'));
  await expect(paper).not.toContainText('Curtain Wall');
  await expect(paper.locator('[data-paper-signature-line]')).toHaveText('');
  await expect(paper.locator('[data-paper-date-line]')).toHaveText('');
  await expect(page.getByTestId('skylight-studio')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('skylight-quotation-pending.png'), fullPage: true });

  current = { ...current, hasPendingPrices: false, pricedTotalIqd: 5_250_000,
    items: current.items.map(item => item.opening.id === 'pending-roof' ? { ...item, status: 'completed', unitPriceIqd: 750_000, totalIqd: 750_000, completedAt: timestamp } : item) };
  await page.getByRole('button', { name: term('Refresh skylight quotation'), exact: true }).click();
  await expect(paper.locator('[data-skylight-total]')).toContainText('5,250,000');
  await expect(paper.locator('[data-skylight-total]')).toContainText(term('Grand total'));
  await expect(paper).not.toContainText('TBD');

  const print = page.getByRole('button', { name: term('Print skylight quotation'), exact: true });
  await page.evaluate(() => { window.print = () => { document.body.dataset.skylightPrintCalled = 'yes'; }; });
  await print.click();
  await expect(page.locator('body')).toHaveAttribute('data-skylight-print-called', 'yes');
  await page.evaluate(() => {
    const privateWidget = document.createElement('aside');
    privateWidget.dataset.privateSkylightWidget = 'true';
    privateWidget.textContent = 'PRIVATE ENGINEERING COSTS AND EDITOR CONTROLS';
    document.body.append(privateWidget);
  });
  await page.emulateMedia({ media: 'print' });
  await expect(paper).toBeVisible();
  await expect(paper.getByRole('region', { name: term('Client signature'), exact: true })).toBeVisible();
  await expect(print).toBeHidden();
  await expect(page.getByRole('link', { name: term('Dashboard'), exact: true })).toBeHidden();
  await expect(page.locator('[data-private-skylight-widget]')).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('skylight-quotation-print.png'), fullPage: true });
  await page.pdf({ path: test.info().outputPath('skylight-quotation.pdf'), format: 'A4', printBackground: true });
  expect(pageErrors).toEqual([]);
  expect(unexpected).toEqual([]);
});
