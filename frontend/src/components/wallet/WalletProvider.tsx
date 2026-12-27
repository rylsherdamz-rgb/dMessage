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
        setAddress(addr);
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
      // The kit remembers the last wallet across page loads. This also preloads
      // the modal, so the first click opens it immediately.
      const remembered = await loadKit().then(otherWalletAddress).catch(() => null);
      if (cancelled) return;
      if (remembered) {
        otherWallet.current = true;
        setAddress(remembered);
      } else if (!otherWallet.current) {
        await sync(); // Freighter auto-detect
        if (cancelled) return;
      }
      w.watch(({ address: addr, error }) => {
        if (otherWallet.current) return;
        if (error) {
          setAddress(null);
        } else {
          setAddress(addr || null);
        }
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
      // Try Stellar Wallet Kit auth modal first (multi-wallet)
      const kit = await loadKit();
      const { address: addr } = await kit.authModal();
      otherWallet.current = kit.selectedModule.productId !== FREIGHTER;
      setAddress(addr);
    } catch {
      // Fallback: Freighter direct connect
      try {
        await requestAccess();
        otherWallet.current = false;
        await sync();
      } catch {
        setAddress(null);
      }
    } finally {
      setIsConnecting(false);
    }
  }, [sync]);

  const disconnect = useCallback(() => {
    loadKit().then((kit) => kit.disconnect()).catch(() => {});
    otherWallet.current = false;
    setAddress(null);
  }, []);

  const signTransaction = useCallback(async (xdr: string): Promise<string> => {
    try {
      const { signedTxXdr } = await (await loadKit()).signTransaction(xdr, {
        networkPassphrase: NETWORK,
      });
      return signedTxXdr;
    } catch {
      const { signedTxXdr } = await freighterSign(xdr, {
        networkPassphrase: NETWORK,
      });
      return signedTxXdr;
    }
  }, []);

  const signAuthEntry = useCallback(
    async (preimageXdrBase64: string): Promise<AuthEntrySignature> => {
      if (!address) throw new Error('Wallet not connected');
      // Prefer the multi-wallet kit; fall back to Freighter directly.
      try {
        const res = await (await loadKit()).signAuthEntry(preimageXdrBase64, {
          networkPassphrase: NETWORK,
          address,
        });
        if (!res.signedAuthEntry) throw new Error('Empty auth-entry signature');
        return {
          signature: Buffer.from(res.signedAuthEntry, 'base64'),
          publicKey: res.signerAddress ?? address,
        };
      } catch {
        const res = await freighterSignAuthEntry(preimageXdrBase64, { address });
        if (res.error) throw new Error(res.error.message ?? 'Auth-entry signing failed');
        if (!res.signedAuthEntry) throw new Error('Empty auth-entry signature');
        return {
          signature: Buffer.from(res.signedAuthEntry, 'base64'),
          publicKey: res.signerAddress ?? address,
        };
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
