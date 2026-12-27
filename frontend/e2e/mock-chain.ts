import type { BrowserContext } from '@playwright/test';
import {
  Address,
  Keypair,
  Networks,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

interface Profile {
  username: string;
  encryption_pubkey: Buffer;
  metadata_ipfs: Buffer;
}

interface Message {
  sender: string;
  content: Buffer;
  timestamp: number;
}

/**
 * In-memory stand-in for the three contracts, the Soroban RPC, IPFS and the
 * Freighter extension, so two users can exchange messages offline. Everything the
 * app would publish is recorded for assertions.
 */
export class MockChain {
  profiles = new Map<string, Profile>();
  inboxes = new Map<string, Message[]>();
  blobs = new Map<string, Buffer>();
  conversations = new Map<string, string[]>();
  /** Contract methods that currently fail, as in an outage. */
  broken = new Set<string>();
  /** Accept transactions but let them fail on the ledger. */
  failOnLedger = false;
  private clock = 1_800_000_000;

  inbox(owner: string): Message[] {
    if (!this.inboxes.has(owner)) this.inboxes.set(owner, []);
    return this.inboxes.get(owner)!;
  }

  push(sender: string, recipient: string, content: Buffer) {
    this.inbox(recipient).push({ sender, content, timestamp: this.clock++ });
  }

  private call(method: string, args: unknown[], commit: boolean): xdr.ScVal {
    const symbolMap = (o: Record<string, xdr.ScVal>) =>
      xdr.ScVal.scvMap(
        Object.entries(o).map(
          ([k, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val }),
        ),
      );
    const u64 = (n: number) => nativeToScVal(n, { type: 'u64' });

    if (this.broken.has(method)) throw new Error('contract trapped');
    switch (method) {
      case 'get_user': {
        const p = this.profiles.get(args[0] as string);
        if (!p) return xdr.ScVal.scvVoid();
        return symbolMap({
          created_at: u64(1),
          encryption_pubkey: xdr.ScVal.scvBytes(p.encryption_pubkey),
          metadata_ipfs: xdr.ScVal.scvBytes(p.metadata_ipfs),
          updated_at: u64(1),
          username: nativeToScVal(p.username, { type: 'string' }),
        });
      }
      case 'my_message_count':
        return nativeToScVal(this.inbox(args[0] as string).length, { type: 'u32' });
      case 'get_messages': {
        const [owner, page, size] = args as [string, number, number];
        return xdr.ScVal.scvVec(
          this.inbox(owner)
            .slice(page * size, (page + 1) * size)
            .map((m) =>
              symbolMap({
                content: xdr.ScVal.scvBytes(m.content),
                read: xdr.ScVal.scvBool(false),
                sender: new Address(m.sender).toScVal(),
                timestamp: u64(m.timestamp),
              }),
            ),
        );
      }
      case 'get_user_conversations':
        return xdr.ScVal.scvVec(
          (this.conversations.get(args[0] as string) ?? []).map((peer) =>
            symbolMap({
              conversation_id: xdr.ScVal.scvBytes(Buffer.alloc(32)),
              last_updated: u64(1),
              peer_address: new Address(peer).toScVal(),
            }),
          ),
        );
      case 'ensure_conversation': {
        const [, a, b] = args as string[];
        if (commit) {
          for (const [owner, peer] of [[a, b], [b, a]]) {
            const list = this.conversations.get(owner) ?? [];
            if (!list.includes(peer)) this.conversations.set(owner, [...list, peer]);
          }
        }
        return xdr.ScVal.scvVoid();
      }
      case 'register_user':
        if (commit) {
          this.profiles.set(args[0] as string, {
            username: String(args[1]),
            encryption_pubkey: Buffer.from(args[2] as Uint8Array),
            metadata_ipfs: Buffer.from(args[3] as Uint8Array),
          });
        }
        return xdr.ScVal.scvVoid();
      case 'send_message': {
        const content = Buffer.from(args[2] as Uint8Array);
        if (content.length > 256) throw new Error('message content exceeds maximum size');
        if (commit) this.push(args[0] as string, args[1] as string, content);
        return xdr.ScVal.scvVoid();
      }
      default:
        throw new Error(`Unexpected contract call: ${method}`);
    }
  }

  private invoke(txXdr: string, commit: boolean): xdr.ScVal {
    const tx = TransactionBuilder.fromXDR(txXdr, Networks.TESTNET);
    const op = tx.operations[0] as unknown as { func: xdr.HostFunction };
    const inv = op.func.invokeContract();
    return this.call(inv.functionName().toString(), inv.args().map(scValToNative), commit);
  }

  private rpc(method: string, params: Record<string, unknown>): unknown {
    switch (method) {
      case 'getLedgerEntries': {
        const key = xdr.LedgerKey.fromXDR((params.keys as string[])[0], 'base64');
        const entry = xdr.LedgerEntryData.account(
          new xdr.AccountEntry({
            accountId: key.account().accountId(),
            balance: xdr.Int64.fromString('100000000'),
            seqNum: xdr.Int64.fromString('1') as unknown as xdr.SequenceNumber,
            numSubEntries: 0,
            inflationDest: null,
            flags: 0,
            homeDomain: '',
            thresholds: Buffer.from([1, 0, 0, 0]),
            signers: [],
            ext: new xdr.AccountEntryExt(0),
          }),
        );
        return {
          latestLedger: 1,
          entries: [
            { key: key.toXDR('base64'), xdr: entry.toXDR('base64'), lastModifiedLedgerSeq: 1 },
          ],
        };
      }
      case 'simulateTransaction':
        return {
          latestLedger: 1,
          minResourceFee: '100',
          transactionData: new SorobanDataBuilder().build().toXDR('base64'),
          events: [],
          results: [
            { auth: [], xdr: this.invoke(params.transaction as string, false).toXDR('base64') },
          ],
        };
      case 'sendTransaction':
        this.invoke(params.transaction as string, !this.failOnLedger);
        return { status: 'PENDING', hash: 'ab'.repeat(32), latestLedger: 1, latestLedgerCloseTime: '1' };
      case 'getTransaction':
        return this.confirmed;
      default:
        throw new Error(`Unexpected RPC method: ${method}`);
    }
  }

  private get confirmed() {
    const kp = Keypair.random();
    const envelope = new xdr.TransactionV1Envelope({
      tx: new xdr.Transaction({
        sourceAccount: xdr.MuxedAccount.keyTypeEd25519(kp.rawPublicKey()),
        fee: 100,
        seqNum: xdr.Int64.fromString('2') as unknown as xdr.SequenceNumber,
        cond: xdr.Preconditions.precondNone(),
        memo: xdr.Memo.memoNone(),
        operations: [],
        ext: new xdr.TransactionExt(0),
      }),
      signatures: [],
    });
    return {
      status: this.failOnLedger ? 'FAILED' : 'SUCCESS',
      latestLedger: 2,
      latestLedgerCloseTime: '1',
      oldestLedger: 1,
      oldestLedgerCloseTime: '1',
      ledger: 2,
      createdAt: '1',
      applicationOrder: 1,
      feeBump: false,
      envelopeXdr: xdr.TransactionEnvelope.envelopeTypeTx(envelope).toXDR('base64'),
      resultXdr: new xdr.TransactionResult({
        feeCharged: xdr.Int64.fromString('100'),
        result: xdr.TransactionResultResult.txSuccess([]),
        ext: new xdr.TransactionResultExt(0),
      }).toXDR('base64'),
      resultMetaXdr: new xdr.TransactionMeta(
        1,
        new xdr.TransactionMetaV1({ txChanges: [], operations: [] }),
      ).toXDR('base64'),
    };
  }

  /** Connects a browser context to this chain with `keypair` as its wallet. */
  async connect(context: BrowserContext, keypair: Keypair) {
    await context.route('https://soroban-testnet.stellar.org/**', async (route) => {
      const { id, method, params } = route.request().postDataJSON();
      const headers = { 'access-control-allow-origin': '*' };
      try {
        await route.fulfill({ headers, json: { jsonrpc: '2.0', id, result: this.rpc(method, params) } });
      } catch (err) {
        await route.fulfill({
          headers,
          json: { jsonrpc: '2.0', id, error: { code: -1, message: (err as Error).message } },
        });
      }
    });
    // User-paid path: no relayer configured.
    await context.route('**/api/relay', (r) => r.fulfill({ status: 503, json: { enabled: false } }));
    await context.route('**/api/ipfs', async (route) => {
      const cid = `Qm${String(this.blobs.size + 1).padStart(44, 'a')}`.replace(/0/g, 'b');
      this.blobs.set(cid, route.request().postDataBuffer()!);
      await route.fulfill({ json: { cid } });
    });
    await context.route('https://gateway.pinata.cloud/ipfs/*', async (route) => {
      const blob = this.blobs.get(route.request().url().split('/').pop()!);
      await route.fulfill({
        status: blob ? 200 : 404,
        headers: { 'access-control-allow-origin': '*' },
        body: blob ?? '',
      });
    });
    await context.exposeFunction('mockSign', (txXdr: string) => {
      const tx = TransactionBuilder.fromXDR(txXdr, Networks.TESTNET);
      tx.sign(keypair);
      return tx.toXDR();
    });
    await context.addInitScript((publicKey) => {
      window.addEventListener('message', async (e) => {
        if (e.data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
        const sign = (window as unknown as { mockSign: (x: string) => Promise<string> }).mockSign;
        const extra =
          e.data.type === 'SUBMIT_TRANSACTION'
            ? { signedTransaction: await sign(e.data.transactionXdr), signerAddress: publicKey }
            : {};
        window.postMessage(
          {
            source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE',
            messagedId: e.data.messageId,
            isConnected: true,
            isAllowed: true,
            publicKey,
            networkDetails: {
              network: 'TESTNET',
              networkPassphrase: 'Test SDF Network ; September 2015',
            },
            ...extra,
          },
          window.location.origin,
        );
      });
    }, keypair.publicKey());
  }
}
