import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

// No Browser connector is available; use the repository's existing Chromium.
// Hold application scripts so this verifies the actual server/client boundary.
const executablePath = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(executablePath) ? executablePath : undefined } });

test('skylight controls wait for hydration and retain the first measurements', async ({ page }) => {
  const errors: string[] = [];
  const writes: string[] = [];
  const heldScripts: string[] = [];
  let releaseScripts!: () => void;
  const scriptsReady = new Promise<void>(resolveReady => { releaseScripts = resolveReady; });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });
  await page.route('**/_next/static/**', async route => {
    if (route.request().resourceType() === 'script') {
      heldScripts.push(route.request().url());
      await scriptsReady;
    }
    await route.continue();
  });

  const studio = page.getByTestId('skylight-studio');
  const length = studio.getByTestId('skylight-length');
  const width = studio.getByTestId('skylight-width');
  try {
    const response = await page.goto('/skylight', { waitUntil: 'commit' });
    expect(response?.status()).toBe(200);
    await expect(studio).toBeVisible();
    await expect.poll(() => heldScripts.length).toBeGreaterThan(0);
    await expect(length).toHaveValue('14');
    await expect(width).toHaveValue('5');
    await expect(length).toBeDisabled();
    await expect(width).toBeDisabled();
    await expect(studio.getByTestId('skylight-glass-option')).toBeDisabled();
  } finally {
    releaseScripts();
  }

  await expect(length).toBeEnabled({ timeout: 20_000 });
  await expect(width).toBeEnabled();
  await length.fill('4');
  await width.fill('3');
  await studio.getByTestId('skylight-screws').fill('0');
  for (const id of ['curbConcrete', 'curbCapping', 'curbFlashing']) await studio.getByTestId(`price-${id}`).fill('0');
  await studio.getByTestId('skylight-glass-option').selectOption('standard');
  await studio.getByTestId('skylight-exchange-rate').fill('1540');
  await expect(studio.getByTestId('skylight-engine-version')).toContainText('78');
  await expect(studio.getByTestId('skylight-selling-usd')).toHaveText('$2,970.82');
  await expect(studio.getByTestId('skylight-selling-iqd')).toHaveText('IQD 4,575,063');
  await expect(length).toHaveValue('4');
  await expect(width).toHaveValue('3');
  await page.screenshot({ path: test.info().outputPath('skylight-first-input-after-hydration.png'), fullPage: true });
  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
});
