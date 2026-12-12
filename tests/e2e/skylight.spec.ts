import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Browser connector tools are unavailable. Use the repository's local Chromium
// with the public calculator; project writes below are authentication checks only.
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({
  serviceWorkers: 'block',
  video: 'off',
  launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined },
});

function observeErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    // The global employee chat checks its session on this public page. Its
    // expected anonymous 401 is separate from calculator rendering failures.
    if (message.type() === 'error' && !(message.location().url.includes('/api/chat')
      && message.text().includes('401 (Unauthorized)'))) errors.push(message.text());
  });
  return errors;
}

async function amount(output: Locator) {
  const text = (await output.innerText())
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0))
    .replaceAll('٫', '.')
    .replaceAll('٬', ',');
  if (!/\d/.test(text) || /TBD|—/.test(text)) return Number.NaN;
  return Number(text.replace(/[^\d.-]/g, ''));
}

async function finiteAmount(output: Locator) {
  await expect.poll(async () => Number.isFinite(await amount(output))).toBe(true);
  return amount(output);
}

async function expectFitsViewport(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const headingFits = await page.getByTestId('skylight-studio').getByRole('heading', { level: 1 }).evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = range.getBoundingClientRect();
    return text.left >= 0 && text.right <= window.innerWidth;
  });
  expect(headingFits).toBe(true);
}

test('one skylight uses the selected selling total and converts it once to whole IQD', async ({ page }) => {
  const errors = observeErrors(page);
  const businessWrites: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      businessWrites.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });
  const response = await page.goto('/skylight');
  expect(response?.status()).toBe(200);
  expect(response?.headers()['x-robots-tag']).toContain('noindex');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  const studio = page.getByTestId('skylight-studio');
  await expect(studio).toBeVisible();
  const materialNamesFit = await studio.locator('.ss-materials .ss-table-scroll').evaluate(container => {
    const bounds = container.getBoundingClientRect();
    const firstName = container.querySelector('tbody th')!.getBoundingClientRect();
    return firstName.left >= bounds.left && firstName.right <= bounds.right;
  });
  expect(materialNamesFit).toBe(true);
  await expect(studio.getByTestId('skylight-length')).toHaveValue('14');
  await expect(studio.getByTestId('skylight-width')).toHaveValue('5');
  await studio.getByTestId('skylight-length').fill('4');
  await studio.getByTestId('skylight-width').fill('3');
  await studio.getByTestId('skylight-screws').fill('0');
  for (const id of ['curbConcrete', 'curbCapping', 'curbFlashing']) await studio.getByTestId(`price-${id}`).fill('0');
  await studio.getByTestId('skylight-glass-option').selectOption('standard');
  const usd = studio.getByTestId('skylight-selling-usd');
  const iqd = studio.getByTestId('skylight-selling-iqd');
  const standard = await finiteAmount(usd);
  expect(standard).toBeGreaterThan(0);

  // Manual additions are one-time selling amounts, independent of glass choice.
  await studio.getByTestId('price-other').fill('125.75');
  await expect.poll(() => amount(usd)).toBeCloseTo(standard + 125.75, 2);
  await studio.getByTestId('price-steel').fill('200.25');
  await expect.poll(() => amount(usd)).toBeCloseTo(standard + 326, 2);
  await studio.getByTestId('skylight-glass-option').selectOption('laminated');
  const laminated = await finiteAmount(usd);
  expect(laminated).toBeGreaterThan(standard + 326);

  const rate = studio.getByTestId('skylight-exchange-rate');
  await expect(rate).toHaveValue('');
  await rate.fill('1540');
  await expect.poll(() => amount(iqd)).toBe(Math.round(laminated * 1540));
  await rate.fill('1560.25');
  await expect.poll(() => amount(iqd)).toBe(Math.round(laminated * 1560.25));
  await expect.poll(() => amount(usd)).toBe(laminated);
  await expect(studio.getByTestId('price-other')).toHaveValue('125.75');
  await expect(studio.getByTestId('price-steel')).toHaveValue('200.25');
  await rate.fill('0');
  await expect.poll(async () => Number.isNaN(await amount(iqd))).toBe(true);
  await rate.fill('1540');
  await studio.getByTestId('skylight-glass-option').selectOption('standard');
  await expect.poll(() => amount(usd)).toBeCloseTo(standard + 326, 2);
  await expect.poll(() => amount(iqd)).toBe(Math.round((standard + 326) * 1540));
  await expectFitsViewport(page);
  await page.screenshot({ path: test.info().outputPath('skylight-selling-price.png'), fullPage: true });
  expect(businessWrites).toEqual([]);
  expect(errors).toEqual([]);
});

test('design dimensions, plan and three-dimensional views remain usable on every viewport', async ({ page }) => {
  const errors = observeErrors(page);
  await page.goto('/skylight');
  const studio = page.getByTestId('skylight-studio');
  await expect(studio).toBeVisible();
  await studio.getByTestId('skylight-length').fill('4');
  await studio.getByTestId('skylight-width').fill('3');
  await studio.getByTestId('skylight-screws').fill('0');
  await studio.getByTestId('skylight-view-2d').click();
  await expect(studio.getByRole('img', { name: 'مخطط سقف السكايلايت', exact: true })).toBeVisible();
  await studio.getByTestId('skylight-view-3d').click();
  await expect(studio.getByRole('img', { name: 'مجسّم ثلاثي الأبعاد قابل للتدوير', exact: true })).toBeVisible();
  await studio.getByRole('button', { name: 'تكبير', exact: true }).click();
  await studio.getByRole('button', { name: 'إعادة زاوية العرض', exact: true }).click();
  await expectFitsViewport(page);

  await studio.getByTestId('skylight-opening-type').selectOption('circle');
  await studio.getByText('جميع أضلاع الفتحة والقطر', { exact: true }).click();
  const radius = studio.getByRole('spinbutton', { name: 'نصف قطر الفتحة الدائرية', exact: true });
  await expect(radius).toBeVisible();
  await radius.fill('2');
  await expect(studio.getByTestId('skylight-length')).toHaveValue('4');
  await expect(studio.getByTestId('skylight-width')).toHaveValue('4');
  await studio.getByTestId('skylight-height-type').selectOption('slope');
  await expect(studio.getByRole('img', { name: 'مجسّم ثلاثي الأبعاد قابل للتدوير', exact: true })).toBeVisible();
  await expectFitsViewport(page);

  await studio.getByTestId('skylight-opening-type').selectOption('rectangle');
  await studio.getByTestId('skylight-length').fill('0');
  await expect(studio.getByRole('alert').first()).toBeVisible();
  await studio.getByTestId('skylight-length').fill('4');
  await studio.getByTestId('skylight-width').fill('3');
  await expect(studio.getByRole('img', { name: 'مجسّم ثلاثي الأبعاد قابل للتدوير', exact: true })).toBeVisible();
  await expectFitsViewport(page);
  await page.screenshot({ path: test.info().outputPath('skylight-design-views.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('version 78 exposes independent glass limits and reference-only pyramid steel', async ({ page }) => {
  const errors = observeErrors(page);
  await page.goto('/skylight');
  const studio = page.getByTestId('skylight-studio');
  await expect(studio.getByTestId('skylight-engine-version')).toContainText('78');
  const first = studio.getByTestId('skylight-glass-limit');
  const second = studio.getByTestId('skylight-glass-limit-other');
  await expect(first).toHaveAttribute('max', '600');
  await expect(second).toHaveAttribute('max', '600');
  await studio.getByTestId('skylight-glass-limit-120').click();
  await expect(first).toHaveValue('120');
  await expect(second).toHaveValue('120');
  await first.fill('100');
  await expect(second).toHaveValue('120');
  await studio.getByTestId('skylight-view-section').click();
  await expect(studio.locator('[data-curb-section]').first()).toBeVisible();
  await studio.getByText('القاعدة وشكل السطح', { exact: true }).click();
  await expect(studio.getByTestId('skylight-curb-follows-roof')).toBeVisible();
  await expect(studio.getByTestId('skylight-curb-material').locator('option[value="other"]')).toHaveCount(1);
  await studio.getByTestId('skylight-system').selectOption('pyramid-steel-grid');
  await studio.getByTestId('skylight-view-3d').click();
  await expect(studio.locator('[data-steel-reference]').first()).toBeVisible();
  await expect(studio.getByRole('img', { name: 'مجسّم ثلاثي الأبعاد قابل للتدوير', exact: true })).toBeVisible();
  await expectFitsViewport(page);
  expect(errors).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('skylight-version-78-controls.png'), fullPage: true });
});

test('public calculator exposes no authenticated project write access', async ({ request }) => {
  const response = await request.get('/skylight?source=shared', {
    maxRedirects: 0,
    headers: { cookie: 'sb-test-auth-token=invalid-session' },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()['x-robots-tag']).toContain('noindex');
  for (const path of ['/skylight/private', '/skylight-admin']) {
    const protectedResponse = await request.get(path, { maxRedirects: 0 });
    expect(protectedResponse.status()).toBe(307);
    expect(new URL(protectedResponse.headers().location, protectedResponse.url()).pathname).toBe('/intake');
  }
  const privateData = await request.get('/api/workspace');
  expect(privateData.status()).toBe(401);
  const projectId = '11111111-1111-4111-8111-111111111111';
  const openingId = '22222222-2222-4222-8222-222222222222';
  const calculations = await request.get(`/api/skylight-calculations?projectId=${projectId}&openingId=${openingId}`);
  expect(calculations.status()).toBe(401);
  const completion = await request.post('/api/skylight-calculations', {
    headers: { origin: 'http://localhost:3003' },
    data: { action: 'complete', projectId, openingId, snapshot: {}, calculationRevision: 0, quotationRevision: 0 },
  });
  expect(completion.status()).toBe(401);
});
