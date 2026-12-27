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

test('a new peer key is noticed while the chat stays open', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  await expect(composer(alice.page)).toBeEnabled();
  await bob.page.goto('/settings');
  await bob.page.getByRole('button', { name: 'Rotate key' }).click();
  await expect(bob.page.getByText('New encryption key published')).toBeVisible();

  // Before the next poll: the send itself must catch it.
  await composer(alice.page).fill('for the new key only');
  await alice.page.getByRole('button', { name: 'Send' }).click();
  await expect(alice.page.getByText('is using a new encryption key')).toBeVisible({
    timeout: 20_000,
  });
  await expect(composer(alice.page)).toBeDisabled();
  await expect(composer(alice.page)).toHaveValue('for the new key only');
  expect(chain.inbox(bob.address)).toHaveLength(0);
});

test('renaming on a device without the key keeps the published key', async ({ browser }) => {
  const chain = new MockChain();
  const laptop = await user(browser, chain);
  await register(laptop.page, 'alice');
  const before = chain.profiles.get(laptop.address)!.encryption_pubkey;

  const phone = await user(browser, chain, laptop.keypair);
  await phone.page.goto('/settings');
  const name = phone.page.getByRole('textbox').first();
  await expect(name).toHaveValue('alice'); // loaded from the chain
  await name.fill('alice_two');
  await phone.page.getByRole('button', { name: 'Update' }).click();
  await expect.poll(() => chain.profiles.get(laptop.address)!.username).toBe('alice_two');
  expect(chain.profiles.get(laptop.address)!.encryption_pubkey.equals(before)).toBe(true);
});

test('messages older than the first read can be loaded', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  const other = Keypair.random().publicKey();
  chain.push(bob.address, alice.address, Buffer.from('from long ago'));
  for (let i = 0; i < 260; i++) chain.push(other, alice.address, Buffer.from(`noise ${i}`));
  await alice.page.reload();
  await expect(alice.page.getByText('No recent messages')).toBeVisible();
  await alice.page.getByRole('button', { name: 'Load older messages' }).click();
  await expect(alice.page.getByText('from long ago')).toBeVisible();
  await expect(alice.page.getByRole('button', { name: 'Load older messages' })).toBeHidden();
});

test('an invite link shows its form on a phone', async ({ browser }) => {
  const chain = new MockChain();
  const alice = await user(browser, chain);
  await alice.page.setViewportSize({ width: 390, height: 800 });
  await register(alice.page, 'alice');
  const friend = Keypair.random().publicKey();
  await alice.page.goto(`/dashboard?new=${friend}`);
  await expect(alice.page.locator(`input[value="${friend}"]`)).toBeInViewport();
});

test('a wallet other than Freighter stays connected across page loads', async ({ browser }) => {
  const chain = new MockChain();
  const { page, context, address: freighter } = await user(browser, chain);
  const xbull = Keypair.random().publicKey();
  await context.addInitScript((address) => {
    localStorage.setItem('@StellarWalletsKit/activeAddress', address);
    localStorage.setItem('@StellarWalletsKit/selectedModuleId', 'xbull');
  }, xbull);
  await page.goto('/settings');
  await expect(page.getByText(xbull.slice(0, 4)).first()).toBeVisible();
  await page.waitForTimeout(3_500); // Freighter's watcher polls every 3 s
  await expect(page.getByText(xbull.slice(0, 4)).first()).toBeVisible();
  await expect(page.getByText(freighter)).toHaveCount(0);
});

const sidebar = (page: Page) => page.getByRole('complementary');
const chatLink = (page: Page, address: string) =>
  sidebar(page).locator(`a[href="/conversation/${address}"]`);

test('a chat opens even if it cannot be listed on-chain, and can be closed and reopened', async ({
  browser,
}) => {
  const chain = new MockChain();
  chain.broken.add('ensure_conversation');
  const alice = await user(browser, chain);
  const bob = await user(browser, chain);
  await register(alice.page, 'alice');
  await register(bob.page, 'bob');

  const start = async () => {
    await alice.page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await alice.page.getByLabel('Stellar address to message').fill(bob.address);
    await alice.page.getByRole('button', { name: 'Start' }).click();
    await expect(alice.page).toHaveURL(new RegExp(bob.address));
  };
  await start();
  await expect(composer(alice.page)).toBeEnabled();
  await expect(chatLink(alice.page, bob.address)).toContainText('@bob');

  await alice.page.locator('header').getByRole('button', { name: 'Close conversation' }).click();
  await expect(alice.page).toHaveURL(/dashboard/);
  await expect(chatLink(alice.page, bob.address)).toHaveCount(0);
  await start();
  await expect(chatLink(alice.page, bob.address)).toBeVisible();

  // Closed again: a new message brings it back.
  await alice.page.locator('header').getByRole('button', { name: 'Close conversation' }).click();
  await expect(chatLink(alice.page, bob.address)).toHaveCount(0);
  await bob.page.goto(`/conversation/${alice.address}`);
  await send(bob.page, 'are you there?');
  await expect(chatLink(alice.page, bob.address)).toBeVisible({ timeout: 25_000 });
});

test('a flooded or unreadable on-chain list does not hide real chats', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  await send(bob.page, 'the real one');
  chain.conversations.set(
    alice.address,
    Array.from({ length: 40 }, () => Keypair.random().publicKey()),
  );
  await alice.page.goto('/dashboard');
  await expect(chatLink(alice.page, bob.address)).toBeVisible();
  await expect(sidebar(alice.page).getByText('Show 35 more without messages')).toBeVisible();
  await alice.page.getByLabel('Filter conversations').fill('bob');
  await expect(sidebar(alice.page).getByRole('link')).toHaveCount(1);

  chain.broken.add('get_user_conversations');
  await alice.page.reload();
  await expect(chatLink(alice.page, bob.address)).toBeVisible();
  await expect(sidebar(alice.page).getByText("Couldn't load all conversations")).toBeVisible({
    timeout: 20_000,
  });
});

test('a message that fails on the ledger can be sent again', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  await expect(composer(alice.page)).toBeEnabled();
  chain.failOnLedger = true;
  await send(alice.page, 'do not lose me');
  await expect(alice.page.getByText('Not sent')).toBeVisible();
  await expect(alice.page.getByText('do not lose me')).toBeVisible();

  chain.failOnLedger = false;
  await alice.page.getByRole('button', { name: 'Try again' }).click();
  await expect(alice.page.getByText('Not sent')).toBeHidden();
  await expect(alice.page.getByText('do not lose me')).toHaveCount(1);
  await expect(bob.page.getByText('do not lose me')).toBeVisible({ timeout: 15_000 });
  expect(chain.inbox(bob.address)).toHaveLength(1);
});

test('messages sent before a rotation open even in a chat never opened before', async ({
  browser,
}) => {
  const chain = new MockChain();
  const alice = await user(browser, chain);
  const bob = await user(browser, chain);
  await register(alice.page, 'alice');
  await register(bob.page, 'bob');
  await alice.page.goto(`/conversation/${bob.address}`);
  await send(alice.page, 'sent with the old key');
  await alice.page.goto('/settings');
  await alice.page.getByRole('button', { name: 'Rotate key' }).click();
  await expect(alice.page.getByText('New encryption key published')).toBeVisible();

  const later = await user(browser, chain, bob.keypair);
  const state = await bob.context.storageState();
  await later.context.addInitScript((items) => {
    for (const { name, value } of items) if (name.includes(':keys:')) localStorage.setItem(name, value);
  }, state.origins[0].localStorage);
  await later.page.goto(`/conversation/${alice.address}`);
  await expect(later.page.getByText('sent with the old key')).toBeVisible({ timeout: 15_000 });
});

test('search finds text in long messages and jumps between matches', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  await send(alice.page, `${'filler words '.repeat(30)} pineapple`);
  for (let i = 0; i < 40; i++) chain.push(alice.address, bob.address, Buffer.from(`note ${i}`));
  await send(alice.page, 'pineapple again');
  await expect(bob.page.getByText('pineapple again')).toBeVisible({ timeout: 15_000 });
  await bob.page.getByRole('button', { name: 'Search messages' }).click();
  await bob.page.getByLabel('Search this conversation').fill('pineapple');
  await expect(bob.page.getByText('1/2')).toBeVisible({ timeout: 15_000 });
  await bob.page.getByRole('button', { name: 'Next match' }).click();
  await expect(bob.page.getByText('2/2')).toBeVisible();
});

test('scrolling up is not interrupted by a new message', async ({ browser }) => {
  const { chain, alice, bob } = await pair(browser);
  for (let i = 0; i < 60; i++) chain.push(alice.address, bob.address, Buffer.from(`note ${i}`));
  const log = bob.page.getByRole('log');
  await expect(bob.page.getByText('note 59')).toBeInViewport({ timeout: 15_000 });
  await log.evaluate((el) => el.scrollTo(0, 0));
  await expect(bob.page.getByText('note 0', { exact: true })).toBeInViewport();
  chain.push(alice.address, bob.address, Buffer.from('a late arrival'));
  await bob.page.waitForTimeout(8_000); // longer than one poll
  await expect(bob.page.getByText('note 0', { exact: true })).toBeInViewport();
});

test('disconnecting lasts across a reload', async ({ browser }) => {
  const chain = new MockChain();
  const alice = await user(browser, chain);
  await register(alice.page, 'alice');
  await alice.page.goto('/settings');
  await alice.page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(alice.page.getByRole('heading', { name: 'Connect Wallet' })).toBeVisible();
  await alice.page.reload();
  await expect(alice.page.getByRole('heading', { name: 'Connect Wallet' })).toBeVisible();
  await alice.page.waitForTimeout(3_500); // Freighter's watcher polls every 3 s
  await expect(alice.page.getByRole('heading', { name: 'Connect Wallet' })).toBeVisible();
});
