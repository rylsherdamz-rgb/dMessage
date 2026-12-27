import test from 'node:test';
import assert from 'node:assert/strict';
import { release, reserve, usageSnapshot } from '../src/lib/relay-guard.ts';
import {
  clientIp,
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
