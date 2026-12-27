import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ONCHAIN_BYTES,
  assertKeyPair,
  decryptBackup,
  encryptBackup,
  fitsOnChain,
  generateKeyPair,
  isCid,
  isEnvelope,
  openBlob,
  openMessage,
  parseBody,
  safetyNumber,
  sealBlob,
  sealMessage,
} from '../src/lib/crypto.ts';

const A = 'GALICE';
const B = 'GBOB';
const CID = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';
/** Throwaway keys, made for this test only. */
const VECTOR = {
  "alice": {
    "pub": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE+BvoZ2vn6woKhVUxC0YWjWDTZ1EkDZhrw//KJN8njR5SfoHafedqM//LKKBOSFr6e1A0ePy+ihiIfVCTlqxEXg==",
    "jwk": {
      "kty": "EC",
      "crv": "P-256",
      "x": "-BvoZ2vn6woKhVUxC0YWjWDTZ1EkDZhrw__KJN8njR4",
      "y": "Un6B2n3najP_yyigTkha-ntQNHj8vooYiH1Qk5asRF4",
      "d": "gqQCE_Nk8LAZL033xXCBooskd8MjvBS4SV7wkp3FzuE"
    }
  },
  "bob": {
    "pub": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEtJYUVvrCenm6yBU4EO4UY6cyKuYPtYErEXyUNtPY9CfRK1k5T09BbjzA0nbo8QFAp6UlKMhB5cKmYNTBnuwEUw==",
    "jwk": {
      "kty": "EC",
      "crv": "P-256",
      "x": "tJYUVvrCenm6yBU4EO4UY6cyKuYPtYErEXyUNtPY9Cc",
      "y": "0StZOU9PQW48wNJ26PEBQKelJSjIQeXCpmDUwZ7sBFM",
      "d": "n9ItWGB1c58e6XeXhrVmI0Rjc5cpQUIVDY460CETiZA"
    }
  },
  "envelope": "0wGxuZwhlVYrvGh+jK6OiOLkjxlr9suSxv2dVA0jhwUB4svf+2qPjWWr8e75HhSuL7tyrEUJUGLQwPpGEF6CsUEsf6hR0g==",
  "safetyNumber": "98140 62547 42325 60517 24785 68793 06192 07479 35052 95865 09036 21827"
};

const alice = await generateKeyPair();
const bob = await generateKeyPair();
const mallory = await generateKeyPair();

const seal = (body, over = {}) =>
  sealMessage({ body, sender: A, recipient: B, senderKey: alice, recipientPub: bob.pub, ...over });
const bobOpens = async (envelope, over = {}) =>
  (
    await openMessage({
      envelope, sender: A, recipient: B, me: B, myKeys: [bob], peerPubs: [alice.pub], ...over,
    })
  ).body;

test('recipient and sender can both open a message', async () => {
  const envelope = await seal({ t: 'hello 👋' });
  assert.deepEqual(await bobOpens(envelope), { t: 'hello 👋' });
  const own = await openMessage({
    envelope, sender: A, recipient: B, me: A, myKeys: [alice], peerPubs: [mallory.pub, bob.pub],
  });
  assert.deepEqual(own, { body: { t: 'hello 👋' }, peerPub: bob.pub });
});

test('envelope hides the plaintext and is never valid UTF-8 text', async () => {
  const envelope = await seal({ t: 'attack at dawn' });
  assert.ok(!Buffer.from(envelope).includes('attack'));
  assert.ok(isEnvelope(envelope));
  assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(envelope));
  assert.ok(!isEnvelope(new TextEncoder().encode('x'.repeat(100))));
});

test('same text encrypts differently; short lengths are indistinguishable', async () => {
  const [a, b, c] = await Promise.all([seal({ t: 'yes' }), seal({ t: 'yes' }), seal({ t: 'no' })]);
  assert.notDeepEqual(a, b);
  assert.equal(a.length, c.length);
});

test('every text that fits stays within the on-chain limit and round-trips', async () => {
  for (const n of [0, 1, 29, 30, 31, 32, 62, 100, 215, 216]) {
    const t = 'a'.repeat(n);
    assert.ok(fitsOnChain({ t }), `${n} should fit`);
    const envelope = await seal({ t });
    assert.ok(envelope.length <= MAX_ONCHAIN_BYTES);
    assert.equal((await bobOpens(envelope)).t, t);
  }
  assert.ok(!fitsOnChain({ t: 'a'.repeat(217) }));
  await assert.rejects(seal({ t: 'a'.repeat(217) }));
  assert.ok(fitsOnChain({ p: { c: 'b' + 'a'.repeat(58), k: 'x'.repeat(44) } }));
});

test('tampering with any byte is rejected', async () => {
  const envelope = await seal({ t: 'pay 10' });
  for (let i = 0; i < envelope.length; i++) {
    const bad = Uint8Array.from(envelope);
    bad[i] ^= 1;
    await assert.rejects(bobOpens(bad), `byte ${i}`);
  }
});

test('a message cannot be reflected or re-attributed', async () => {
  const envelope = await seal({ t: 'hi' });
  await assert.rejects(bobOpens(envelope, { sender: B, recipient: A }));
  await assert.rejects(bobOpens(envelope, { sender: 'GMALLORY' }));
});

test('a message cannot be reflected even between equal keys', async () => {
  // With one shared keypair only the authenticated addresses tell the directions apart.
  const envelope = await seal({ t: 'hi' }, { recipientPub: alice.pub });
  const open = (sender, recipient) =>
    openMessage({ envelope, sender, recipient, me: B, myKeys: [alice], peerPubs: [alice.pub] });
  assert.equal((await open(A, B)).body.t, 'hi');
  await assert.rejects(open(B, A));
});

test('a third party cannot open or forge messages', async () => {
  const envelope = await seal({ t: 'secret' });
  await assert.rejects(bobOpens(envelope, { myKeys: [mallory] }));
  const forged = await seal({ t: 'I am Alice' }, { senderKey: mallory });
  await assert.rejects(bobOpens(forged));
});

test('retired keys still open old messages after rotation', async () => {
  const envelope = await seal({ t: 'old' });
  const newBob = await generateKeyPair();
  const newAlice = await generateKeyPair();
  assert.equal(
    (await bobOpens(envelope, { myKeys: [newBob, bob], peerPubs: [newAlice.pub, alice.pub] })).t,
    'old',
  );
});

test("keys stored by older versions (key_ops: ['deriveKey']) still work", async () => {
  const legacy = { ...alice, jwk: { ...alice.jwk, key_ops: ['deriveKey'], ext: true } };
  assert.equal((await bobOpens(await seal({ t: 'x' }, { senderKey: legacy }))).t, 'x');
});

test('blobs round-trip and reject the wrong key', async () => {
  const data = crypto.getRandomValues(new Uint8Array(5000));
  const { blob, k } = await sealBlob(data);
  assert.deepEqual(await openBlob(blob, k), data);
  await assert.rejects(openBlob(blob, (await sealBlob(data)).k));
});

test('peer-controlled JSON is validated', () => {
  assert.deepEqual(parseBody('{"t":5,"f":{"c":"../../evil","k":"k"}}'), {});
  const { f } = parseBody(JSON.stringify({ f: { c: CID, k: 'k', n: 'x'.repeat(999), s: -1 } }));
  assert.equal(f.n.length, 200);
  assert.equal(f.s, 0);
  assert.ok(isCid(CID));
  assert.ok(!isCid(`${CID}/../x`));
});

test('safety number matches on both sides and changes with any key', async () => {
  const n = await safetyNumber({ address: A, pub: alice.pub }, { address: B, pub: bob.pub });
  assert.match(n, /^(\d{5} ){11}\d{5}$/);
  assert.equal(n, await safetyNumber({ address: B, pub: bob.pub }, { address: A, pub: alice.pub }));
  assert.notEqual(
    n,
    await safetyNumber({ address: A, pub: mallory.pub }, { address: B, pub: bob.pub }),
  );
  assert.notEqual(
    n,
    await safetyNumber({ address: 'GOTHER', pub: alice.pub }, { address: B, pub: bob.pub }),
  );
});

test('backup needs the right passphrase and sane parameters', async () => {
  const file = await encryptBackup({ keys: [alice] }, 'correct horse battery');
  assert.ok(!file.includes(alice.jwk.d));
  assert.ok(JSON.parse(file).iterations >= 600_000);
  assert.deepEqual(await decryptBackup(file, 'correct horse battery'), { keys: [alice] });
  await assert.rejects(decryptBackup(file, 'wrong'), /Wrong passphrase/);
  await assert.rejects(decryptBackup('nope', 'x'), /not a dMessage backup/);
  const hostile = JSON.stringify({ ...JSON.parse(file), iterations: 1e12 });
  await assert.rejects(decryptBackup(hostile, 'x'), /Unsupported/);
});

test('mismatched keypairs are rejected on import', async () => {
  await assertKeyPair(alice);
  await assert.rejects(assertKeyPair({ pub: bob.pub, jwk: alice.jwk }));
});

test('an envelope written by an earlier version still opens', async () => {
  // Fixed input and output: any change to the format or key derivation breaks this.
  const { alice, bob, envelope } = VECTOR;
  const { body } = await openMessage({
    envelope: Uint8Array.from(Buffer.from(envelope, 'base64')),
    sender: A, recipient: B, me: B, myKeys: [bob], peerPubs: [alice.pub],
  });
  assert.deepEqual(body, { t: 'known answer' });
  assert.equal(
    await safetyNumber({ address: A, pub: alice.pub }, { address: B, pub: bob.pub }),
    VECTOR.safetyNumber,
  );
});
