import { test, expect, type Browser, type Page } from '@playwright/test';
import { Keypair } from '@stellar/stellar-sdk';
import { MockChain } from './mock-chain';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function user(browser: Browser, chain: MockChain, keypair = Keypair.random()) {
  const context = await browser.newContext();
  await chain.connect(context, keypair);
  return { page: await context.newPage(), address: keypair.publicKey(), keypair, context };
}

async function register(page: Page, name: string) {
  await page.goto('/dashboard');
  await page.getByPlaceholder('satoshi').fill(name);
  await page.getByRole('button', { name: 'Register on-chain' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(composer(page)).toHaveValue('');
}

/** Everything published on-chain or to IPFS, as searchable text. */
const published = (chain: MockChain) =>
  Buffer.concat([
    ...[...chain.inboxes.values()].flat().map((m) => m.content),
    ...chain.blobs.values(),
  ]).toString('latin1');

async function pair(browser: Browser) {
  const chain = new MockChain();
  const alice = await user(browser, chain);
  const bob = await user(browser, chain);
  await register(alice.page, 'alice');
  await register(bob.page, 'bob');
  await alice.page.goto(`/conversation/${bob.address}`);
  await bob.page.goto(`/conversation/${alice.address}`);
  return { chain, alice, bob };
}

test('messages are readable by both people and by nobody else', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  const violations: string[] = [];
  for (const { page } of [alice, bob]) {
    page.on('console', (m) => {
      if (m.text().includes('Content Security Policy')) violations.push(m.text());
    });
  }

  await send(alice.page, 'the eagle lands at noon');
  await expect(bob.page.getByText('the eagle lands at noon')).toBeVisible({ timeout: 15_000 });
  await expect(alice.page.getByText('the eagle lands at noon')).toBeVisible({ timeout: 15_000 });

  // Too long for the chain: goes to IPFS, still encrypted.
  const long = 'long secret '.repeat(40).trim();
  await send(bob.page, long);
  await expect(alice.page.getByText(long)).toBeVisible({ timeout: 15_000 });

  await alice.page.locator('input[type=file]').setInputFiles({
    name: 'passport-scan.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await alice.page.getByRole('button', { name: 'Send' }).click();
  await expect(bob.page.getByRole('img', { name: 'passport-scan.png' })).toBeVisible({
    timeout: 15_000,
  });

  expect(chain.inbox(bob.address)).toHaveLength(2);
  expect(chain.blobs.size).toBe(2);
  const raw = published(chain);
  for (const secret of ['eagle', 'long secret', 'passport-scan', 'PNG']) {
    expect(raw).not.toContain(secret);
  }
  expect(violations).toEqual([]);
});

test('sending is blocked when the peer has no key', async ({ browser }) => {
  const chain = new MockChain();
  const alice = await user(browser, chain);
  await register(alice.page, 'alice');
  await alice.page.goto(`/conversation/${Keypair.random().publicKey()}`);
  await expect(alice.page.getByText("hasn't published an encryption key")).toBeVisible();
  await expect(composer(alice.page)).toBeDisabled();
});

test('a changed peer key pauses sending until accepted', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  await expect(composer(alice.page)).toBeEnabled();
  await send(alice.page, 'before rotation');
  await expect(bob.page.getByText('before rotation')).toBeVisible({ timeout: 15_000 });

  const before = chain.profiles.get(bob.address)!.encryption_pubkey;
  await bob.page.goto('/settings');
  await bob.page.getByRole('button', { name: 'Rotate key' }).click();
  await expect(bob.page.getByText('New encryption key published')).toBeVisible();
  expect(chain.profiles.get(bob.address)!.encryption_pubkey.equals(before)).toBe(false);

  await alice.page.reload();
  await expect(alice.page.getByText('is using a new encryption key')).toBeVisible();
  await expect(composer(alice.page)).toBeDisabled();
  await alice.page.getByRole('button', { name: 'Accept new key' }).click();
  await send(alice.page, 'after rotation');

  await bob.page.goto(`/conversation/${alice.address}`);
  await expect(bob.page.getByText('after rotation')).toBeVisible({ timeout: 15_000 });
  await expect(bob.page.getByText('before rotation')).toBeVisible();
});

test('both people see the same safety number', async ({ browser }) => {
  const { alice, bob } = await pair(browser);
  const numbers = await Promise.all(
    [alice, bob].map(async ({ page }) => {
      await page.getByRole('button', { name: 'End-to-end encrypted' }).click();
      return page.getByTestId('safety-number').textContent();
    }),
  );
  expect(numbers[0]).toMatch(/^(\d{5} ){11}\d{5}$/);
  expect(numbers[0]).toBe(numbers[1]);
  await alice.page.getByRole('button', { name: 'Mark as verified' }).click();
  await expect(alice.page.getByRole('button', { name: 'Encrypted · verified' })).toBeVisible();
});

test('a key backup restores access on a new device', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  await send(alice.page, 'remember this');
  await expect(bob.page.getByText('remember this')).toBeVisible({ timeout: 15_000 });

  await bob.page.goto('/settings');
  await bob.page.getByLabel(/Backup passphrase/).fill('correct horse battery');
  const download = bob.page.waitForEvent('download');
  await bob.page.getByRole('button', { name: 'Save backup' }).click();
  const file = await (await download).path();

  const phone = await user(browser, chain, bob.keypair);
  await phone.page.goto(`/conversation/${alice.address}`);
  await expect(phone.page.getByText("Can't decrypt")).toBeVisible();
  await expect(composer(phone.page)).toBeDisabled();

  await phone.page.goto('/settings');
  await phone.page.getByLabel(/Backup passphrase/).fill('correct horse battery');
  await phone.page.getByLabel('Backup file').setInputFiles(file);
  await expect(phone.page.getByText('Restored 1 key')).toBeVisible();
  await phone.page.goto(`/conversation/${alice.address}`);
  await expect(phone.page.getByText('remember this')).toBeVisible();
  await expect(composer(phone.page)).toBeEnabled();
});

test('old plaintext messages are labelled, and new ones past 100 still show', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  for (let i = 0; i < 120; i++) chain.push(bob.address, alice.address, Buffer.from(`legacy ${i}`));
  await send(bob.page, 'newest message');
  await expect(alice.page.getByText('newest message')).toBeVisible({ timeout: 15_000 });
  await expect(alice.page.getByText('Not encrypted').first()).toBeVisible();
});
