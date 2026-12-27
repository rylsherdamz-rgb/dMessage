import { test, expect } from '@playwright/test';

const ADS = '**/pagead2.googlesyndication.com/**';

test('app routes get a strict CSP; every route gets hardening headers', async ({ request }) => {
  const app = (await request.get('/dashboard')).headers();
  expect(app['content-security-policy']).toContain("default-src 'self'");
  expect(app['content-security-policy']).not.toContain('google');
  for (const path of ['/', '/settings', '/conversation/x']) {
    const h = (await request.get(path)).headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-powered-by']).toBeUndefined();
  }
});

test('ad scripts load on public pages but do not survive into the app', async ({ page }) => {
  let adRequests = 0;
  await page.route(ADS, (r) => {
    adRequests += 1;
    return r.fulfill({ contentType: 'text/javascript', body: 'window.adRan = true;' });
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate('window.adRan')).toBe(true);
  await page.getByRole('link', { name: 'Start Chatting' }).click();
  await expect(page).toHaveURL('/dashboard');
  await page.waitForFunction('window.adRan === undefined'); // survives the reload
  await expect(page.getByRole('heading', { name: 'Connect Wallet' })).toBeVisible();
  expect(adRequests).toBe(1);
});

test('analytics never receives a wallet address', async ({ page }) => {
  const address = `G${'A'.repeat(55)}`;
  const sent: string[] = [];
  await page.route('**/_vercel/insights/**', (r) => {
    sent.push(r.request().postData() ?? '');
    return r.fulfill({ body: '' });
  });
  await page.goto(`/conversation/${address}`);
  // Run the registered beforeSend hook the way the analytics script does.
  const url = await page.waitForFunction((a) => {
    const queue = (window as unknown as { vaq?: [string, unknown][] }).vaq ?? [];
    const hook = queue.find(([name]) => name === 'beforeSend')?.[1] as
      | ((e: { type: string; url: string }) => { url: string })
      | undefined;
    return hook?.({ type: 'pageview', url: `${location.origin}/conversation/${a}?new=${a}` }).url;
  }, address);
  expect(await url.jsonValue()).toMatch(/\/conversation\/(\[address\]|%5Baddress%5D)$/);
  expect(sent.join()).not.toContain(address);
});

test('SEO: metadata, sitemap, robots and share image', async ({ page, request }) => {
  await page.goto('/security');
  await expect(page).toHaveTitle(/^Security.*dMessage$/);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', /\/security$/);
  await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute('content', /opengraph-image/);
  expect((await request.get('/opengraph-image')).headers()['content-type']).toBe('image/png');
  expect(await (await request.get('/sitemap.xml')).text()).toContain('/privacy');
  expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /conversation');
  expect((await request.get('/.well-known/security.txt')).status()).toBe(200);
});

test('invite link leads to a pre-filled chat; bad ones 404', async ({ page, request }) => {
  const address = `G${'A'.repeat(55)}`;
  await page.goto(`/invite/${address}`);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await expect(page.getByRole('link', { name: 'Start encrypted chat' })).toHaveAttribute(
    'href',
    `/dashboard?new=${address}`,
  );
  expect((await request.get('/invite/not-an-address')).status()).toBe(404);
});

test('public APIs reject cross-site and malformed requests', async ({ request }) => {
  const evil = { origin: 'https://evil.example' };
  for (const path of ['/api/contact', '/api/ipfs']) {
    expect((await request.post(path, { headers: evil, data: {} })).status()).toBe(403);
  }
  expect((await request.post('/api/contact', { data: { name: 'x' } })).status()).toBe(422);
});

test('public pages are server-rendered, so crawlers see the content', async ({ request }) => {
  for (const [path, text] of [
    ['/', 'Before you connect'],
    ['/security', 'What is encrypted'],
    ['/privacy', '<h1'],
    ['/about', '<h1'],
  ]) {
    expect(await (await request.get(path)).text()).toContain(text);
  }
});

test('entering the app from a page without ads still gets the strict CSP', async ({ page }) => {
  await page.goto('/no-such-page');
  await page.evaluate("window.fromPublicPage = true");
  // Client-side navigation, as a link on the page would do.
  await page.evaluate("window.next.router.push('/dashboard')");
  await expect(page).toHaveURL('/dashboard');
  await page.waitForFunction('window.fromPublicPage === undefined');
});

test('the hero tagline is readable in light mode', async ({ page }) => {
  await page.route(ADS, (r) => r.abort());
  await page.addInitScript(() => localStorage.setItem('dmessage:theme', 'light'));
  await page.goto('/');
  const tagline = page.locator('p', { hasText: /^Encrypted messages/ }).first();
  await expect(tagline).toBeVisible();
  expect(await tagline.evaluate((el) => getComputedStyle(el).color)).not.toBe('rgb(255, 255, 255)');
});
