import './resolve-src.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { encryptBackup, generateKeyPair } = await import('../src/lib/crypto.ts');
const ks = await import('../src/lib/keystore.ts');

const PASS = 'correct horse battery';
const PEER = 'GPEER';
const own = await generateKeyPair();
const [k1, k2, k3] = (await Promise.all([1, 2, 3].map(generateKeyPair))).map((k) => k.pub);
const restore = async (me, peers, keys = [own]) =>
  ks.importKeys(me, await encryptBackup({ address: me, keys, peers }, PASS), PASS);

test('the first key seen is pinned and a later one waits for acceptance', () => {
  ks.observePeerKey('A1', PEER, k1);
  const rec = ks.observePeerKey('A1', PEER, k2, k3);
  assert.equal(rec.accepted, k1);
  assert.deepEqual(rec.keys, [k2, k1, k3]);
  // Neither the new key nor what it claims to replace is trusted yet.
  assert.deepEqual(ks.trustedKeys(rec), [k1]);
  ks.acceptPeerKey('A1', PEER, k2);
  assert.deepEqual(ks.trustedKeys(ks.getPeer('A1', PEER)), [k2, k1]);
});

test('verification belongs to one key', () => {
  ks.observePeerKey('A2', PEER, k1);
  ks.setPeerVerified('A2', PEER, k1, true);
  ks.acceptPeerKey('A2', PEER, k1);
  assert.equal(ks.getPeer('A2', PEER).verified, k1);
  ks.observePeerKey('A2', PEER, k2);
  ks.acceptPeerKey('A2', PEER, k2);
  assert.equal(ks.getPeer('A2', PEER).verified, undefined);
});

test('records from older versions keep their accepted key trusted', () => {
  assert.deepEqual(ks.trustedKeys({ keys: [k3, k2, k1], accepted: k2 }), [k2, k1]);
});

test('a restored backup reveals a key that changed meanwhile', async () => {
  // The new device met the peer after the change, and took the new key on sight.
  ks.observePeerKey('A3', PEER, k2, k1);
  await restore('A3', { [PEER]: { keys: [k1], accepted: k1, verified: k1 } });
  const rec = ks.getPeer('A3', PEER);
  assert.equal(rec.accepted, k1);
  assert.equal(rec.verified, k1);
  assert.ok(!ks.trustedKeys(rec).includes(k2));
  assert.ok(rec.keys.includes(k2));
});

test('a backup does not override a key verified on this device', async () => {
  ks.observePeerKey('A4', PEER, k2);
  ks.setPeerVerified('A4', PEER, k2, true);
  await restore('A4', { [PEER]: { keys: [k1], accepted: k1, verified: k1 } });
  assert.equal(ks.getPeer('A4', PEER).accepted, k2);
  assert.equal(ks.getPeer('A4', PEER).verified, k2);
});

test('verification survives a restore when both agree', async () => {
  ks.observePeerKey('A5', PEER, k1);
  await restore('A5', { [PEER]: { keys: [k1], accepted: k1, verified: k1 } });
  assert.equal(ks.getPeer('A5', PEER).verified, k1);
});

test('unusable contacts are skipped without losing the rest', async () => {
  const count = await restore('A6', {
    [PEER]: { keys: [k2, 'garbage', k1], accepted: k2 },
    GBAD: { keys: ['garbage'], accepted: 'garbage' },
    GNULL: null,
  });
  assert.equal(count, 1);
  assert.deepEqual(ks.getPeer('A6', PEER).keys, [k2, k1]);
  assert.equal(ks.getPeer('A6', 'GBAD'), null);
  assert.ok(ks.findKey('A6', own.pub));
});

test('a backup for another wallet or without keys changes nothing', async () => {
  const other = await encryptBackup({ address: 'GOTHER', keys: [own], peers: {} }, PASS);
  await assert.rejects(ks.importKeys('A7', other, PASS), /different wallet/);
  await assert.rejects(restore('A7', {}, []), /no keys/);
  const mixed = { pub: k1, jwk: own.jwk };
  await assert.rejects(restore('A7', { [PEER]: { keys: [k1], accepted: k1 } }, [mixed]));
  assert.equal(ks.getKeyring('A7').length, 0);
  assert.equal(ks.getPeer('A7', PEER), null);
});
