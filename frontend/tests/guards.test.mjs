import test from 'node:test';
import assert from 'node:assert/strict';
import { release, reserve, usageSnapshot } from '../src/lib/relay-guard.ts';
import {
  clientIp,
  createDailyBudget,
  createRateLimiter,
  escapeHtml,
  originAllowed,
  readBody,
} from '../src/lib/request-guard.ts';
import { isAppRoute, isStellarAddress } from '../src/lib/site.ts';

const req = (headers = {}, body) =>
  new Request('https://app.test/api', { method: 'POST', headers, body });

test('relay limits hold, and released reservations are returned', () => {
  process.env.RELAY_MAX_ACTIONS_PER_ADDRESS_PER_DAY = '2';
  process.env.RELAY_DAILY_XLM_CAP = '1';
  const tx = { caller: 'GA', method: 'send_message_sponsored', feeStroops: 4_000_000 };
  assert.ok(reserve(tx).ok);
  assert.ok(reserve(tx).ok);
  assert.equal(reserve(tx).status, 503, 'daily XLM cap');
  assert.equal(usageSnapshot().spentXlm, 0.8);
  release(tx);
  assert.equal(usageSnapshot().spentXlm, 0.4);
  const cheap = { ...tx, feeStroops: 1000 };
  assert.ok(reserve(cheap).ok);
  assert.equal(reserve(cheap).status, 429, 'per-address cap');
  assert.equal(reserve({ ...tx, caller: 'GB', feeStroops: NaN }).status, 400);
  assert.equal(reserve({ ...tx, caller: 'GB', feeStroops: 9_000_000 }).status, 400);
});

test('rate limiter blocks over the limit and resets', () => {
  const ok = createRateLimiter(2, 1000);
  assert.deepEqual([ok('a', 0), ok('a', 1), ok('a', 2), ok('b', 2)], [true, true, false, true]);
  assert.ok(ok('a', 1000));
});

test('the daily upload budget is shared, refundable and resets', () => {
  let limit = 10;
  const take = createDailyBudget(() => limit);
  assert.deepEqual([take(6, 0), take(6, 1), take(4, 2)], [true, false, true]);
  take(-4, 3);
  assert.ok(take(4, 4));
  assert.ok(take(10, 86_400_000), 'next day');
  limit = NaN;
  assert.ok(!take(1, 2 * 86_400_000), 'a malformed limit refuses');
});

test('cross-site origins are rejected', () => {
  const host = 'app.test';
  assert.ok(originAllowed(req({ host, origin: 'https://app.test' })));
  assert.ok(!originAllowed(req({ host, origin: 'https://evil.test' })));
  assert.ok(!originAllowed(req({ host, origin: 'null' })));
  assert.ok(originAllowed(req({ host })));
  assert.ok(!originAllowed(req({ host }), 'https://x.test'));
  assert.ok(originAllowed(req({ origin: 'https://x.test' }), 'https://y.test, https://x.test'));
});

test('bodies over the limit are refused without a content-length', async () => {
  const stream = () =>
    new Request('https://app.test', {
      method: 'POST',
      duplex: 'half',
      body: new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array(60));
          c.enqueue(new Uint8Array(60));
          c.close();
        },
      }),
    });
  assert.equal(await readBody(stream(), 100), null);
  assert.equal((await readBody(stream(), 120)).length, 120);
  assert.equal(await readBody(new Response(stream().body), 100), null);
});

test('contact form HTML is escaped', () => {
  assert.equal(
    escapeHtml(`<a href="x" onclick='y'>&`),
    '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;',
  );
});

test('small helpers', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })), '1.1.1.1');
  assert.ok(isStellarAddress(`G${'A'.repeat(55)}`));
  assert.ok(!isStellarAddress('abc123'));
  assert.ok(isAppRoute('/conversation/GX'));
  assert.ok(!isAppRoute('/settingsfoo'));
});
