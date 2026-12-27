'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  getAddress,
  isConnected,
  requestAccess,
  signTransaction as freighterSign,
  signAuthEntry as freighterSignAuthEntry,
  WatchWalletChanges,
} from '@stellar/freighter-api';
import { Buffer } from 'buffer';
import { AuthEntryUnsupported } from '@/lib/gasless';

/** Signature returned by a wallet over a Soroban auth-entry preimage. */
export interface AuthEntrySignature {
  signature: Buffer;
  publicKey: string;
}

const NETWORK = 'Test SDF Network ; September 2015';

type Kit = typeof import('@creit.tech/stellar-wallets-kit').StellarWalletsKit;
let kitPromise: Promise<Kit> | null = null;

/**
 * Loads the multi-wallet kit in the browser only. It needs `window` at import
 * time; importing it statically would stop every page from being server-rendered.
 */
function loadKit(): Promise<Kit> {
  kitPromise ??= (async () => {
    const [kit, freighter, xbull, lobstr, hana] = await Promise.all([
      import('@creit.tech/stellar-wallets-kit'),
      import('@creit.tech/stellar-wallets-kit/modules/freighter'),
      import('@creit.tech/stellar-wallets-kit/modules/xbull'),
      import('@creit.tech/stellar-wallets-kit/modules/lobstr'),
      import('@creit.tech/stellar-wallets-kit/modules/hana'),
    ]);
    kit.StellarWalletsKit.init({
      modules: [
        new freighter.FreighterModule(),
        new xbull.xBullModule(),
        new lobstr.LobstrModule(),
        new hana.HanaModule(),
      ],
      network: kit.Networks.TESTNET,
    });
    return kit.StellarWalletsKit;
  })().catch((err) => {
    kitPromise = null; // a failed download can be retried on the next click
    throw err;
  });
  return kitPromise;
}

const FREIGHTER = 'freighter';
/** Where the kit remembers the last wallet. Read directly so Freighter needn't wait for it. */
const KIT_WALLET = '@StellarWalletsKit/selectedModuleId';
/** Set on disconnect, so a reload doesn't connect again by itself. */
const SIGNED_OUT = 'dmessage:signed-out';

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setSignedOut(value: boolean) {
  try {
    if (value) localStorage.setItem(SIGNED_OUT, '1');
    else localStorage.removeItem(SIGNED_OUT);
  } catch {
    /* storage unavailable */
  }
}

/** Wallets report failures as plain objects; the app expects real errors. */
function walletError(err: unknown): Error {
  const message = (err as { message?: unknown } | null)?.message;
  const text = typeof message === 'string' && message ? message : 'The wallet declined';
  return /does not support/i.test(text) ? new AuthEntryUnsupported(text) : new Error(text);
}

/** Address of the remembered wallet, unless it is Freighter (which has its own sync). */
async function otherWalletAddress(kit: Kit): Promise<string | null> {
  try {
    if (kit.selectedModule.productId === FREIGHTER) return null;
    return (await kit.getAddress()).address;
  } catch {
    return null; // nothing remembered
  }
}

interface WalletContext {
  address: string | null;
  publicKey: string | null;
  isConnected: boolean;
  isConnecting: boolean;
  /** False until it is known whether a wallet is already connected. */
  isReady: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  signTransaction: (xdr: string) => Promise<string>;
  /**
   * Signs a Soroban authorization-entry preimage (base64 XDR of the
   * HashIdPreimage) with the connected wallet. Used for gasless / fee-sponsored
   * transactions where the user authorizes the contract invocation without being
   * the transaction source. Returns the raw signature + the signer's public key.
   */
  signAuthEntry: (preimageXdrBase64: string) => Promise<AuthEntrySignature>;
}

const Ctx = createContext<WalletContext>({
  address: null,
  publicKey: null,
  isConnected: false,
  isConnecting: false,
  isReady: false,
  connect: async () => {},
  disconnect: () => {},
  signTransaction: async () => '',
  signAuthEntry: async () => {
    throw new Error('Wallet not connected');
  },
});

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const watcher = useRef<WatchWalletChanges | null>(null);

  // True while a wallet other than Freighter is connected. Freighter's own state
  // must not replace it, or the address shown would not be the one that signs.
  const otherWallet = useRef(false);

  // Original Freighter sync + WatchWalletChanges (proven working)
  const sync = useCallback(async () => {
    try {
      const { isConnected: connected } = await isConnected();
      if (connected) {
        const { address: addr } = await getAddress();
        setAddress(addr || null);
      } else {
        setAddress(null);
      }
    } catch {
      setAddress(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const w = new WatchWalletChanges(3000);
    watcher.current = w;
    (async () => {
      const wallet = stored(KIT_WALLET);
      if (!stored(SIGNED_OUT)) {
        if (wallet && wallet !== FREIGHTER) {
          const remembered = await loadKit().then(otherWalletAddress).catch(() => null);
          if (cancelled) return;
          if (remembered) {
            otherWallet.current = true;
            setAddress(remembered);
          }
        }
        if (!otherWallet.current) await sync(); // Freighter auto-detect
        if (cancelled) return;
      }
      setIsReady(true);
      void loadKit().catch(() => {}); // preload, so the first click opens the modal at once
      w.watch(({ address: addr, error }) => {
        if (otherWallet.current || stored(SIGNED_OUT)) return;
        setAddress(error ? null : addr || null);
      });
    })();
    return () => {
      cancelled = true;
      w.stop();
    };
  }, [sync]);

  const connect = useCallback(async () => {
    setIsConnecting(true);
    try {
      const kit = await loadKit().catch(() => null);
      if (kit) {
        const { address: addr } = await kit.authModal();
        otherWallet.current = kit.selectedModule.productId !== FREIGHTER;
        setSignedOut(false);
        setAddress(addr);
      } else {
        // The wallet list couldn't be downloaded; Freighter works without it.
        const { error } = await requestAccess();
        if (error) return;
        otherWallet.current = false;
        setSignedOut(false);
        await sync();
      }
    } catch {
      /* cancelled or declined: stay as we were */
    } finally {
      setIsConnecting(false);
    }
  }, [sync]);

  const disconnect = useCallback(() => {
    loadKit().then((kit) => kit.disconnect()).catch(() => {});
    otherWallet.current = false;
    setSignedOut(true);
    setAddress(null);
  }, []);

  // Requests go only to the connected wallet. Trying a second one after a refusal
  // would ask again for something the user just declined.
  const signTransaction = useCallback(
    async (xdr: string): Promise<string> => {
      if (!address) throw new Error('Wallet not connected');
      const opts = { networkPassphrase: NETWORK, address };
      try {
        if (otherWallet.current) {
          return (await (await loadKit()).signTransaction(xdr, opts)).signedTxXdr;
        }
        const { signedTxXdr, error } = await freighterSign(xdr, opts);
        if (error) throw error;
        return signedTxXdr;
      } catch (err) {
        throw walletError(err);
      }
    },
    [address],
  );

  const signAuthEntry = useCallback(
    async (preimageXdrBase64: string): Promise<AuthEntrySignature> => {
      if (!address) throw new Error('Wallet not connected');
      const opts = { networkPassphrase: NETWORK, address };
      try {
        const res = otherWallet.current
          ? await (await loadKit()).signAuthEntry(preimageXdrBase64, opts)
          : await freighterSignAuthEntry(preimageXdrBase64, opts);
        if ('error' in res && res.error) throw res.error;
        if (!res.signedAuthEntry) throw new Error('Empty auth-entry signature');
        return {
          signature: Buffer.from(res.signedAuthEntry, 'base64'),
          publicKey: res.signerAddress || address,
        };
      } catch (err) {
        throw walletError(err);
      }
    },
    [address],
  );

  return (
    <Ctx.Provider
      value={{
        address,
        publicKey: address,
        isConnected: !!address,
        isConnecting,
        isReady,
        connect,
        disconnect,
        signTransaction,
        signAuthEntry,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useWallet() {
  return useContext(Ctx);
}
