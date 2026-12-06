import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';
import { supabaseConfigError } from '../../src/lib/supabase/config';

// Browser connector tools are unavailable; use the repository's local browser.
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({
  serviceWorkers: 'block',
  video: 'off',
  launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined },
});

test.describe('login before browser JavaScript loads', () => {
  test.use({ javaScriptEnabled: false });

  for (const query of ['', '?redirectTo=%2Fdashboard%3Fview%3Dassigned']) {
    test(`server response includes the complete login form${query ? ' with a return URL' : ''}`, async ({ page }) => {
      const response = await page.goto(`/login${query}`);
      expect(response?.status()).toBe(200);
      const html = await response!.text();
      expect(html).toMatch(/<input\b[^>]*autocomplete="username"/i);
      expect(html).toMatch(/<input\b[^>]*type="password"/i);
      await expect(page.getByLabel(en.auth.username, { exact: true })).toBeVisible();
      await expect(page.getByLabel(en.auth.password, { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: en.auth.loginButton, exact: true })).toBeVisible();
      await expect(page.getByText(en.common.loading, { exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: en.auth.skylightCalculator, exact: true })).toHaveAttribute('href', '/skylight');
    });
  }

  test('missing configuration is reported in the initial server response', async ({ page }) => {
    await page.goto('/login?configuration=missing');
    await expect(page.getByText(supabaseConfigError, { exact: true })).toBeVisible();
    await expect(page.getByLabel(en.auth.username, { exact: true })).toBeVisible();
  });
});

async function useLocale(page: Page, locale: 'en' | 'ar') {
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
}

for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: hydrated login reports rejected credentials and permits retry`, async ({ page }) => {
    const messages = locale === 'en' ? en : ar;
    const errors: string[] = [];
    const attempts: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await useLocale(page, locale);
    await page.route('**/api/auth/resolve-login', async route => {
      expect(route.request().method()).toBe('POST');
      attempts.push(route.request().postDataJSON().username as string);
      await route.fulfill({ status: 401, json: { error: 'Username or password is incorrect.' } });
    });
    // No real credentials or authentication requests leave the test browser.
    await page.route('**/auth/v1/**', route => route.abort('blockedbyclient'));
    await page.goto('/login?redirectTo=%2Fdashboard');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const username = page.getByLabel(messages.auth.username, { exact: true });
    const password = page.getByLabel(messages.auth.password, { exact: true });
    const submit = page.getByRole('button', { name: messages.auth.loginButton, exact: true });
    await username.fill('indoor.fixture');
    await password.fill('fixture-only-password');
    await submit.click();
    await expect(page.locator('form .bg-danger-surface')).toBeVisible();
    await expect(submit).toBeEnabled();
    await username.fill('indoor.fixture.retry');
    await submit.click();
    await expect.poll(() => attempts.length).toBe(2);
    await expect(submit).toBeEnabled();
    await expect(password).toHaveValue('fixture-only-password');
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fdashboard$/);
    expect(attempts).toEqual(['indoor.fixture', 'indoor.fixture.retry']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

for (const [returnUrl, destination] of [
  ['/dashboard?view=assigned', '/dashboard?view=assigned'],
  ['https://example.invalid/workspace', '/'],
] as const) {
  test(`successful Indoor Sales sign-in returns to ${destination}`, async ({ page }) => {
    const email = 'indoor.fixture@example.invalid';
    const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const jwtPart = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = `${jwtPart({ alg: 'HS256', typ: 'JWT' })}.${jwtPart({ sub: userId, email, role: 'authenticated', exp: expiresAt })}.fixture-signature`;
    const calls: string[] = [];
    await useLocale(page, 'en');
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/auth/resolve-login') {
        calls.push('resolve');
        expect(request.postDataJSON()).toEqual({ username: 'indoor.fixture' });
        return route.fulfill({ json: { email } });
      }
      if (url.pathname === '/auth/v1/token') {
        calls.push('sign-in');
        expect(request.postDataJSON()).toMatchObject({ email, password: 'fixture-only-password' });
        return route.fulfill({ json: {
          access_token: token, token_type: 'bearer', refresh_token: 'fixture-refresh-token',
          expires_in: 3600, expires_at: expiresAt,
          user: { id: userId, email, aud: 'authenticated', role: 'authenticated',
            app_metadata: { provider: 'email', providers: ['email'] },
            user_metadata: { full_name: 'Indoor fixture', role: 'Indoor Sales' }, created_at: new Date().toISOString() },
        } });
      }
      if (url.pathname === '/api/auth/bootstrap-profile') {
        calls.push('bootstrap');
        return route.fulfill({ json: { ok: true } });
      }
      if (url.origin !== 'http://localhost:3003') return route.abort('blockedbyclient');
      url.searchParams.delete('_rsc');
      if (`${url.pathname}${url.search}` === destination) {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><h1>Indoor fixture workspace</h1></body></html>' });
      }
      // A racing router.refresh() must not send synthetic session cookies to
      // the real login proxy or calculator's session check.
      if (calls.includes('sign-in') && ['/login', '/skylight'].includes(url.pathname)) {
        return route.fulfill({ status: 303, headers: { location: destination } });
      }
      if (!['GET', 'HEAD'].includes(request.method())) return route.fulfill({ status: 405, json: { error: 'Unexpected fixture request' } });
      return route.continue();
    });
    await page.goto(`/login?redirectTo=${encodeURIComponent(returnUrl)}`);
    await page.getByLabel(en.auth.username, { exact: true }).fill('indoor.fixture');
    await page.getByLabel(en.auth.password, { exact: true }).fill('fixture-only-password');
    await page.getByRole('button', { name: en.auth.loginButton, exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Indoor fixture workspace' })).toBeVisible();
    expect(new URL(page.url()).origin).toBe('http://localhost:3003');
    expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(destination);
    expect(calls).toEqual(['resolve', 'sign-in', 'bootstrap']);
  });
}
