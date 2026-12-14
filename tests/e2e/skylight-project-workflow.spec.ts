import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { calculateSnapshotSellingPrice, defaultSkylightSnapshot, SkylightIncompletePricingError, type SkylightDesignSnapshot } from '../../src/lib/skylight-engine/snapshot';
import { defaultSkylightSnapshot as defaultLegacySnapshot } from '../../src/lib/skylight-engine/legacy-53/snapshot';
import type { Json } from '../../src/lib/supabase/database.types';
import type { SkylightCalculation, SkylightCalculationContext, SkylightQueueItem } from '../../src/lib/skylight-workflow/types';
import { translateTerm } from '../../src/lib/i18nFormatting';

// Browser connector tools are unavailable. Render the real linked workspace and
// intercept its business APIs so these checks never mutate live project records.
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const openingId = '22222222-2222-4222-8222-222222222222';
const secondOpeningId = '33333333-3333-4333-8333-333333333333';
const engineerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const linkedPath = `/skylight?projectId=${projectId}&openingId=${openingId}`;
const saveLabel = 'Save calculation draft';
const completeLabel = 'Complete skylight quotation';
const completionNotice = 'Skylight quotation saved. The sales quotation remains unchanged.';
const timestamp = '2026-12-07T09:00:00.000Z';
type SubmittedCalculation = { action: 'save' | 'complete'; projectId: string; openingId: string; calculationRevision: number; quotationRevision: number; snapshot: SkylightDesignSnapshot };

function completedInputs() {
  const snapshot = defaultSkylightSnapshot();
  snapshot.project = { ...snapshot.project, length: 3.75, width: 2.25, screwCount: 0 };
  snapshot.prices = { ...snapshot.prices, curbConcrete: '0', curbCapping: '0', curbFlashing: '0' };
  snapshot.currency = { ...snapshot.currency, iqdPerUsd: '1540' };
  return snapshot;
}

function calculation(): SkylightCalculation {
  return {
    id: '44444444-4444-4444-8444-444444444444', project_id: projectId, opening_id: openingId,
    status: 'draft', revision: 2, request_cycle: 1, source_workflow_revision: 7,
    opening_snapshot: { id: openingId, floor: 'Roof', room: 'Atrium', width: 350, height: 240, quantity: 1, opening_type: 'Skylight', opening_direction: null },
    assigned_to: engineerId, requested_by: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', requested_at: timestamp,
    snapshot: completedInputs() as unknown as Json, selling_price_iqd: null, engine_version: null,
    completed_by: null, completed_at: null, updated_at: timestamp,
  };
}

function projectContext(job: SkylightCalculation | null = calculation()): SkylightCalculationContext {
  return {
    calculation: job, projectLabel: 'Engineer skylight fixture', quotationRevision: 7,
    canCalculate: true, canViewQuotation: false, readOnly: job === null,
    opening: { id: openingId, floor: 'Roof', room: 'Atrium', width: 350, height: 240, quantity: 1, opening_type: 'Skylight', opening_direction: null },
  };
}

async function isolate(page: Page, context: () => SkylightCalculationContext, options: { conflict?: boolean; queue?: SkylightQueueItem[]; locale?: 'en' | 'ar' } = {}) {
  const posts: SubmittedCalculation[] = [];
  const pageErrors: string[] = [];
  const unexpected: string[] = [];
  const result = { sellingPriceIqd: 0 };
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(locale => localStorage.setItem('alumex_locale', locale), options.locale ?? 'en');
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/chat' && request.method() === 'GET') {
      return route.fulfill({ status: 403, json: { error: 'Chat is unavailable in the calculator fixture.' } });
    }
    if (url.pathname === '/api/notifications' && request.method() === 'GET') {
      return route.fulfill({ json: { userId: engineerId, role: 'Project Engineer', notifications: [], unreadCount: 0, remindersAvailable: true } });
    }
    if (url.pathname === `/api/projects/${projectId}/files` && request.method() === 'GET') {
      return route.fulfill({ json: { files: [], canUpload: true, maxBytes: 26_214_400 } });
    }
    if (url.pathname === '/api/skylight-calculations' && request.method() === 'GET') {
      if (!url.searchParams.get('projectId')) return route.fulfill({ json: { calculations: options.queue ?? [] } });
      return route.fulfill({ json: context() });
    }
    if (url.pathname === '/api/skylight-calculations' && request.method() === 'POST') {
      const body = request.postDataJSON() as SubmittedCalculation;
      posts.push(body);
      if (options.conflict) return route.fulfill({ status: 409, json: { error: 'Fixture: the quotation changed on another device.' } });
      const current = context();
      const previous = current.calculation!;
      let trusted: ReturnType<typeof calculateSnapshotSellingPrice> | null = null;
      if (body.action === 'complete') {
        try { trusted = calculateSnapshotSellingPrice(body.snapshot); }
        catch (error) {
          if (error instanceof SkylightIncompletePricingError) {
            return route.fulfill({ status: 400, json: { error: error.message, missingInputs: error.missingInputs } });
          }
          throw error;
        }
      }
      const next: SkylightCalculation = {
        ...previous, status: body.action === 'complete' ? 'completed' : 'draft', revision: previous.revision + 1,
        snapshot: body.snapshot as unknown as Json, selling_price_iqd: trusted?.sellingPriceIqd ?? null,
        engine_version: trusted?.engineVersion ?? null, completed_by: trusted ? engineerId : null,
        completed_at: trusted ? timestamp : null,
      };
      current.calculation = next;
      if (trusted) result.sellingPriceIqd = trusted.sellingPriceIqd;
      // Keep the request observable while the UI disables both action buttons.
      await new Promise(resolve => setTimeout(resolve, 100));
      return route.fulfill({ json: { calculation: next, quotationRevision: current.quotationRevision, ...(trusted ? { sellingPriceIqd: trusted.sellingPriceIqd } : {}) } });
    }
    unexpected.push(`${request.method()} ${url.pathname}`);
    return route.fulfill({ status: 404, json: { error: 'Unexpected business API blocked by browser fixture.' } });
  });
  return { posts, pageErrors, unexpected, result };
}

test('engineer reopens a draft, saves it and completes one selling price with current revisions', async ({ page }) => {
  const current = projectContext();
  const fixture = await isolate(page, () => current);
  await page.goto(linkedPath);
  const studio = page.getByTestId('skylight-studio');
  await expect(studio).toBeVisible();
  // Saved design values take precedence over the opening's measured dimensions.
  await expect(studio.getByTestId('skylight-length')).toHaveValue('3.75');
  await expect(studio.getByTestId('skylight-width')).toHaveValue('2.25');
  await studio.getByTestId('skylight-length').fill('4.5');
  await studio.getByTestId('price-other').fill('77.25');
  await studio.getByRole('button', { name: saveLabel, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Skylight calculation draft saved. The quotation remains TBD.' })).toBeVisible();
  expect(fixture.posts).toHaveLength(1);
  expect(fixture.posts[0]).toMatchObject({ action: 'save', projectId, openingId, calculationRevision: 2, quotationRevision: 7, snapshot: { engineVersion: '78', project: { length: 4.5 }, prices: { other: '77.25' } } });
  expect(current.calculation?.revision).toBe(3);
  expect(current.quotationRevision).toBe(7);

  await page.reload();
  await expect(studio.getByTestId('skylight-length')).toHaveValue('4.5');
  await expect(studio.getByTestId('price-other')).toHaveValue('77.25');
  await studio.getByTestId('skylight-glass-option').selectOption('laminated');
  const complete = studio.getByRole('button', { name: completeLabel, exact: true });
  await expect(complete).toBeEnabled();
  await complete.click();
  await expect(page.getByRole('status').filter({ hasText: completionNotice })).toBeVisible();
  expect(fixture.posts).toHaveLength(2);
  expect(fixture.posts[1]).toMatchObject({ action: 'complete', projectId, openingId, calculationRevision: 3, quotationRevision: 7, snapshot: { engineVersion: '78', glassOption: 'laminated', project: { length: 4.5 }, prices: { other: '77.25' } } });
  expect(fixture.result.sellingPriceIqd).toBeGreaterThan(0);
  await expect(page.getByRole('region', { name: 'Project skylight calculation', exact: true })).toContainText(new Intl.NumberFormat('en-GB').format(fixture.result.sellingPriceIqd));
  await expect(studio.getByTestId('skylight-length')).toBeDisabled();
  await expect(studio.getByTestId('skylight-glass-option')).toBeDisabled();
  await expect(studio.getByRole('button', { name: completeLabel, exact: true })).toHaveCount(0);
  await expect(studio.getByRole('button', { name: saveLabel, exact: true })).toHaveCount(0);
  expect(current.quotationRevision).toBe(7);
  await expect(page.getByRole('link', { name: 'View skylight quotation', exact: true })).toHaveAttribute('href', `/skylight?projectId=${projectId}&view=quotation`);
  expect(fixture.posts).toHaveLength(2);
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('skylight-completed-project.png'), fullPage: true });
});

test('a version 53 draft retains its price until an explicit version 78 upgrade is saved', async ({ page }) => {
  const legacy = defaultLegacySnapshot();
  legacy.project = { ...legacy.project, length: 4, width: 3, screwCount: 0 };
  legacy.prices = { ...legacy.prices, curbConcrete: '0', curbCapping: '0', curbFlashing: '0' };
  legacy.currency.iqdPerUsd = '1540';
  const before = structuredClone(legacy);
  const current = projectContext({ ...calculation(), snapshot: legacy as unknown as Json, engine_version: '53' });
  const fixture = await isolate(page, () => current);
  await page.goto(linkedPath);
  const studio = page.getByTestId('skylight-studio');
  await expect(studio.getByTestId('skylight-engine-version')).toContainText('53');
  await expect(studio.getByTestId('skylight-selling-iqd')).toHaveText('IQD 4,344,063');
  await expect(studio.getByTestId('skylight-glass-limit-other')).toHaveCount(0);
  expect(fixture.posts).toEqual([]);
  await studio.getByTestId('skylight-upgrade-engine').click();
  await expect(studio.getByTestId('skylight-engine-version')).toContainText('78');
  await expect(studio.getByTestId('skylight-length')).toHaveValue('4');
  await expect(studio.getByTestId('skylight-width')).toHaveValue('3');
  await expect(studio.getByTestId('skylight-glass-limit-other')).toBeVisible();
  await studio.getByTestId('skylight-glass-limit').fill('120');
  await studio.getByTestId('skylight-glass-limit-other').fill('100');
  expect(current.calculation?.snapshot).toEqual(before);
  await studio.getByRole('button', { name: saveLabel, exact: true }).click();
  await expect.poll(() => fixture.posts.length).toBe(1);
  expect(fixture.posts[0]).toMatchObject({ action: 'save', calculationRevision: 2,
    snapshot: { engineVersion: '78', company: { limit: 120, limitOther: 100 } } });
  expect(current.quotationRevision).toBe(7);
  expect(legacy).toEqual(before);
  await page.reload();
  await expect(studio.getByTestId('skylight-engine-version')).toContainText('78');
  await expect(studio.getByTestId('skylight-glass-limit-other')).toHaveValue('100');
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('skylight-explicit-engine-upgrade.png'), fullPage: true });
});

test('a completed version 53 design keeps its historical geometry and selling price read-only', async ({ page }) => {
  const legacy = defaultLegacySnapshot();
  legacy.project = { ...legacy.project, length: 4, width: 3, screwCount: 0 };
  legacy.prices = { ...legacy.prices, curbConcrete: '0', curbCapping: '0', curbFlashing: '0' };
  legacy.currency.iqdPerUsd = '1540';
  const current = projectContext({ ...calculation(), status: 'completed', snapshot: legacy as unknown as Json,
    selling_price_iqd: 4_344_063, engine_version: '53', completed_by: engineerId, completed_at: timestamp });
  current.canCalculate = false;
  current.readOnly = true;
  const fixture = await isolate(page, () => current);
  await page.goto(linkedPath);
  const studio = page.getByTestId('skylight-studio');
  await expect(studio.getByTestId('skylight-engine-version')).toContainText('53');
  await expect(studio.getByTestId('skylight-selling-iqd')).toHaveText('IQD 4,344,063');
  await expect(studio.getByTestId('skylight-length')).toBeDisabled();
  await expect(studio.getByTestId('skylight-upgrade-engine')).toBeDisabled();
  expect(fixture.posts).toEqual([]);
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('a revision conflict retains the design and blocks further saves until reloading', async ({ page }) => {
  const fixture = await isolate(page, () => projectContext(), { conflict: true });
  await page.goto(linkedPath);
  const studio = page.getByTestId('skylight-studio');
  await expect(studio).toBeVisible();
  await studio.getByTestId('skylight-length').fill('4.125');
  await studio.getByTestId('price-other').fill('25.00');
  await studio.getByRole('button', { name: saveLabel, exact: true }).click();
  const conflict = page.getByRole('alert').filter({ hasText: 'Fixture: the quotation changed on another device.' });
  await expect(conflict).toBeVisible();
  await expect(conflict).toContainText('Your calculation is still on this page.');
  await expect(studio.getByTestId('skylight-length')).toHaveValue('4.125');
  await expect(studio.getByTestId('price-other')).toHaveValue('25.00');
  await expect(studio.getByRole('button', { name: saveLabel, exact: true })).toBeDisabled();
  await expect(studio.getByRole('button', { name: completeLabel, exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Reload latest quotation', exact: true })).toBeEnabled();
  expect(fixture.posts).toHaveLength(1);
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('Arabic engineer saves and completes a priced quotation while all three base prices remain blank', async ({ page }) => {
  const snapshot = completedInputs();
  snapshot.project = { ...snapshot.project, length: 4, width: 3 };
  const baseInputs = ['curbConcrete', 'curbCapping', 'curbFlashing'];
  for (const id of baseInputs) snapshot.prices[id] = '';
  const job = calculation();
  job.snapshot = snapshot as unknown as Json;
  const current = projectContext(job);
  const fixture = await isolate(page, () => current, { locale: 'ar' });
  await page.goto(linkedPath);
  const studio = page.getByTestId('skylight-studio');
  await expect(studio).toBeVisible();
  const save = studio.getByRole('button', { name: 'حفظ مسودة الحساب', exact: true });
  const complete = studio.getByRole('button', { name: translateTerm('ar', completeLabel), exact: true });
  for (const id of baseInputs) {
    await expect(studio.getByTestId(`price-${id}`)).toHaveValue('');
    await expect(studio.getByTestId(`price-${id}`)).not.toHaveAttribute('aria-invalid', 'true');
  }
  await expect(studio.getByTestId('skylight-selling-iqd')).toHaveText('IQD 4,575,063');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'تم حفظ مسودة حساب السكايلايت. يبقى سعره في عرض السعر TBD.' })).toBeVisible();
  expect(current.calculation?.revision).toBe(3);
  const saved = current.calculation?.snapshot as unknown as SkylightDesignSnapshot;
  expect(saved.project.length).toBe(4);
  for (const id of baseInputs) expect(saved.prices[id]).toBe('');
  await page.reload();
  for (const id of baseInputs) await expect(studio.getByTestId(`price-${id}`)).toHaveValue('');
  await complete.click();
  await expect(page.getByRole('status').filter({ hasText: translateTerm('ar', completionNotice) })).toBeVisible();
  await expect(page.locator('#skylight-project-context').getByRole('alert')).toHaveCount(0);
  expect(fixture.posts.map(post => post.action)).toEqual(['save', 'complete']);
  expect(fixture.posts.map(post => post.calculationRevision)).toEqual([2, 3]);
  expect(current.calculation?.status).toBe('completed');
  expect(current.quotationRevision).toBe(7);
  expect(fixture.result.sellingPriceIqd).toBe(4_575_063);
  for (const id of baseInputs) expect(fixture.posts[1].snapshot.prices[id]).toBe('');
  await page.screenshot({ path: test.info().outputPath('skylight-arabic-optional-base-prices.png'), fullPage: true });
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Arabic completion still identifies a missing core price and focuses its input for correction', async ({ page }) => {
  const snapshot = completedInputs();
  snapshot.prices.mullion = '';
  for (const id of ['curbConcrete', 'curbCapping', 'curbFlashing']) delete snapshot.prices[id];
  const current = projectContext({ ...calculation(), snapshot: snapshot as unknown as Json });
  const fixture = await isolate(page, () => current, { locale: 'ar' });
  await page.goto(linkedPath);
  const studio = page.getByTestId('skylight-studio');
  const complete = studio.getByRole('button', { name: translateTerm('ar', completeLabel), exact: true });
  await complete.click();
  const issues = studio.getByRole('list', { name: 'بيانات الحساب الناقصة', exact: true });
  await expect(issues.getByRole('button')).toHaveCount(1);
  await expect(studio.locator('#skylight-issue-price-mullion')).toBeVisible();
  await issues.getByRole('button').click();
  await expect(studio.getByTestId('price-mullion')).toBeFocused();
  await expect(studio.getByTestId('price-mullion')).toHaveAttribute('aria-invalid', 'true');
  await studio.getByTestId('price-mullion').fill('38.30');
  await expect(issues).toHaveCount(0);
  await complete.click();
  await expect(page.getByRole('status').filter({ hasText: translateTerm('ar', completionNotice) })).toBeVisible();
  expect(current.calculation?.status).toBe('completed');
  expect(fixture.posts.map(post => post.action)).toEqual(['complete', 'complete']);
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('legacy manually priced skylights without a calculation render read-only', async ({ page }) => {
  const fixture = await isolate(page, () => projectContext(null));
  await page.goto(linkedPath);
  await expect(page.getByRole('heading', { name: 'Engineer skylight fixture', exact: true })).toBeVisible();
  await expect(page.getByText('No engineer calculation recorded', { exact: true })).toBeVisible();
  await expect(page.getByTestId('skylight-studio')).toHaveCount(0);
  await expect(page.getByRole('button', { name: saveLabel, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: completeLabel, exact: true })).toHaveCount(0);
  expect(fixture.posts).toEqual([]);
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('engineer queue links scope each calculation to one project and opening', async ({ page }) => {
  const first = calculation();
  const queue: SkylightQueueItem[] = [
    { ...first, status: 'pending', projectLabel: 'First skylight request', openingLabel: 'Roof · East' },
    { ...first, id: '55555555-5555-4555-8555-555555555555', opening_id: secondOpeningId, projectLabel: 'Second skylight request', openingLabel: 'Roof · West' },
  ];
  const fixture = await isolate(page, () => projectContext(), { queue });
  await page.goto('/skylight?requests=1');
  const links = page.getByRole('link', { name: 'Open calculation', exact: true });
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAttribute('href', linkedPath);
  await expect(links.nth(1)).toHaveAttribute('href', `/skylight?projectId=${projectId}&openingId=${secondOpeningId}`);
  await expect(page.getByText('First skylight request', { exact: true })).toBeVisible();
  await expect(page.getByText('Second skylight request', { exact: true })).toBeVisible();
  expect(fixture.posts).toEqual([]);
  expect(fixture.pageErrors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
