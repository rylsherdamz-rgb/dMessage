import './resolve-src.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  Account,
  Address,
  Keypair,
  Networks,
  SorobanDataBuilder,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';

const sponsor = Keypair.random();
const RESOURCE_FEE = 100_000;
const net = { sequence: '41', sent: [], replies: [], simError: null };

const accountEntry = (key) =>
  xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId: xdr.LedgerKey.fromXDR(key, 'base64').account().accountId(),
      balance: xdr.Int64.fromString('100000000'),
      seqNum: xdr.Int64.fromString(net.sequence),
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: '',
      thresholds: Buffer.from([1, 0, 0, 0]),
      signers: [],
      ext: new xdr.AccountEntryExt(0),
    }),
  ).toXDR('base64');

const txResult = (result) =>
  new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString('0'),
    result,
    ext: new xdr.TransactionResultExt(0),
  }).toXDR('base64');

const rpc = {
  getLedgerEntries: ({ keys }) => ({
    latestLedger: 10,
    entries: [{ key: keys[0], xdr: accountEntry(keys[0]), lastModifiedLedgerSeq: 1 }],
  }),
  simulateTransaction: () =>
    net.simError
      ? { latestLedger: 10, error: net.simError, events: [] }
      : {
          latestLedger: 10,
          minResourceFee: String(RESOURCE_FEE),
          transactionData: new SorobanDataBuilder().setResourceFee(RESOURCE_FEE).build().toXDR('base64'),
          results: [{ xdr: xdr.ScVal.scvVoid().toXDR('base64'), auth: [] }],
          events: [],
        },
  sendTransaction: ({ transaction }) => {
    net.sent.push(TransactionBuilder.fromXDR(transaction, Networks.TESTNET));
    const reply = net.replies.shift() ?? { status: 'PENDING' };
    return { hash: 'ab'.repeat(32), latestLedger: 10, latestLedgerCloseTime: '1', ...reply };
  },
};

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    const { id, method, params } = JSON.parse(body);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: rpc[method](params) }));
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
after(() => server.close());

for (const name of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY']) delete process.env[name];
process.env.NEXT_PUBLIC_SOROBAN_RPC = `http://127.0.0.1:${server.address().port}`;
process.env.SPONSOR_SECRET = sponsor.secret();

const { CONTRACT_IDS } = await import('../src/lib/contract-ids.ts');
const { GET, POST } = await import('../src/app/api/relay/route.ts');

async function signedCall(user = Keypair.random()) {
  const call = new xdr.InvokeContractArgs({
    contractAddress: new Address(CONTRACT_IDS.messages).toScAddress(),
    functionName: 'send_message_sponsored',
    args: [
      new Address(sponsor.publicKey()).toScVal(),
      new Address(user.publicKey()).toScVal(),
      nativeToScVal('hi'),
    ],
  });
  const auth = await authorizeEntry(
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(user.publicKey()).toScAddress(),
          nonce: xdr.Int64.fromString('7'),
          signatureExpirationLedger: 0,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
        subInvocations: [],
      }),
    }),
    user,
    100,
    Networks.TESTNET,
  );
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(call);
  return { func: func.toXDR('base64'), auth: auth.toXDR('base64') };
}

let ip = 0;
async function post(body, headers = {}) {
  const res = await POST(
    new Request('https://app.test/api/relay', {
      method: 'POST',
      headers: { host: 'app.test', 'x-real-ip': `10.0.0.${ip++}`, ...headers },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, ...(await res.json()) };
}
const usage = async () => (await (await GET()).json()).usage.spentXlm;

test('the sponsor signs only a transaction the server built', async () => {
  const call = await signedCall();
  // Extra fields, such as a transaction of the client's own, have no effect.
  const res = await post({ ...call, xdr: 'AAAA', fee: '99999999', sequence: '9223372036854775807' });
  assert.equal(res.status, 200);
  const tx = net.sent.at(-1);
  assert.equal(tx.source, sponsor.publicKey());
  assert.equal(tx.sequence, '42');
  assert.equal(Number(tx.fee), RESOURCE_FEE + 10_000);
  assert.equal(tx.minAccountSequence, undefined);
  assert.ok(Number(tx.timeBounds.maxTime) - Date.now() / 1000 <= 61);
  assert.equal(tx.operations.length, 1);
  assert.equal(tx.operations[0].func.toXDR('base64'), call.func);
  assert.equal(tx.operations[0].auth.length, 2);
  assert.ok(sponsor.verify(tx.hash(), tx.signatures[0].signature()));
});

test("a client's own transaction is refused", async () => {
  const sent = net.sent.length;
  const tx = new TransactionBuilder(new Account(sponsor.publicKey(), '9223372036854775806'), {
    fee: '5000000',
    networkPassphrase: Networks.TESTNET,
  })
    .setTimeout(60)
    .build();
  assert.equal((await post({ xdr: tx.toXDR() })).status, 400);
  assert.equal(net.sent.length, sent);
});

test('a replayed signature is refused before anything is spent', async () => {
  const [sent, spent] = [net.sent.length, await usage()];
  net.simError = 'nonce already exists';
  assert.equal((await post(await signedCall())).status, 400);
  net.simError = null;
  assert.equal(net.sent.length, sent);
  assert.equal(await usage(), spent);
});

test('a sequence clash is retried and paid for once', async () => {
  const [sent, spent] = [net.sent.length, await usage()];
  net.replies = [
    { status: 'ERROR', errorResultXdr: txResult(xdr.TransactionResultResult.txBadSeq()) },
    { status: 'TRY_AGAIN_LATER' },
  ];
  assert.equal((await post(await signedCall())).status, 200);
  assert.equal(net.sent.length, sent + 3);
  assert.equal(+((await usage()) - spent).toFixed(4), 0.011);
});

test('a rejected transaction gives its budget back', async () => {
  const spent = await usage();
  net.replies = [
    { status: 'ERROR', errorResultXdr: txResult(xdr.TransactionResultResult.txInsufficientBalance()) },
  ];
  assert.equal((await post(await signedCall())).status, 502);
  assert.equal(await usage(), spent);
});

test('concurrent requests are submitted one after another', async () => {
  const calls = await Promise.all(Array.from({ length: 5 }, () => signedCall()));
  const results = await Promise.all(calls.map((c) => post(c)));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200]);
});

test('other sites and oversized or malformed requests are refused', async () => {
  const call = await signedCall();
  assert.equal((await post(call, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await post(call, { origin: 'https://app.test' })).status, 200);
  assert.equal((await post({ ...call, pad: 'x'.repeat(20_000) })).status, 413);
  assert.equal((await post('text')).status, 400);
});

test('nothing is relayed without a sponsor', async () => {
  delete process.env.SPONSOR_SECRET;
  assert.equal((await GET()).status, 503);
  assert.equal((await post(await signedCall())).status, 503);
});
