'use client';

import { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  LogOut,
  KeyRound,
  ShieldCheck,
  CircleUserRound,
  RefreshCw,
  Sun,
  Moon,
} from 'lucide-react';
import { Nav } from '@/components/layout/Nav';
import { ConnectGate } from '@/components/layout/ConnectGate';
import { Avatar } from '@/components/ui/Avatar';
import { QrCode } from '@/components/ui/QrCode';
import { Spinner } from '@/components/ui/Spinner';
import { useWallet } from '@/components/wallet/WalletProvider';
import { useProfile } from '@/hooks/useProfile';
import { InviteButton } from '@/components/ui/InviteButton';
import { KeyBackup } from '@/components/settings/KeyBackup';
import { adoptLegacyKey, findKey, getKeyring } from '@/lib/keystore';
import { CONTRACT_IDS } from '@/lib/stellar';
import { displayName, registerUser, validateUsername } from '@/lib/registry';
import { useTheme } from '@/lib/theme';

export default function SettingsPage() {
  const { address } = useWallet();
  // Keyed so a typed name or passphrase never carries over to another account.
  return <Settings key={address ?? 'none'} />;
}

function Settings() {
  const { isConnected, address, disconnect, signTransaction, signAuthEntry } = useWallet();
  const { data: profile, isLoading, refetch } = useProfile(address);
  const { theme, toggle: toggleTheme } = useTheme();

  const [username, setUsername] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Bumped after the keyring changes so the values below are re-read.
  const [, setKeyVersion] = useState(0);
  const publishedKey = profile?.encryptionPubkey ?? null;
  const keyCount = address ? getKeyring(address).length : 0;
  const keyActive = !!address && !!publishedKey && !!findKey(address, publishedKey);

  useEffect(() => {
    if (!address || !publishedKey) return;
    adoptLegacyKey(address, publishedKey);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-read localStorage
    setKeyVersion((v) => v + 1);
  }, [address, publishedKey]);

  useEffect(() => {
    // Seed the editable field from the on-chain profile once it loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (profile?.username) setUsername(profile.username);
  }, [profile?.username]);

  const copyAddress = async () => {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  /** Publishes the profile; `rotateKey` also replaces the encryption key. */
  const handleRegister = async (rotateKey = false) => {
    const name = rotateKey && profile ? profile.username : username.trim();
    if (!name || saving || !address || !CONTRACT_IDS.userRegistry) return;

    const v = validateUsername(name);
    // Rotation republishes the existing name, which may predate these rules.
    if (!rotateKey && !v.ok) {
      setStatus(v.reason ?? 'Invalid username');
      return;
    }

    setSaving(true);
    setStatus(null);
    try {
      const write = await registerUser(address, name, signTransaction, signAuthEntry, {
        rotateKey,
      });
      setKeyVersion((v) => v + 1);
      setStatus('Submitted. Waiting for the network to confirm…');
      // Stay busy until then: another change now would start from the old profile
      // and could undo this one.
      try {
        await write.confirm();
      } catch (err) {
        console.error('[Settings] not confirmed:', err);
        setStatus('The network did not confirm the change. Please try again.');
        return;
      }
      await refetch();
      setStatus(
        rotateKey ? 'New encryption key published. Save a fresh backup.' : 'Profile updated on-chain.',
      );
    } catch (err) {
      console.error('[Settings] register failed:', err);
      setStatus('Registration failed. The username may be taken, or the wallet declined.');
    } finally {
      setSaving(false);
    }
  };

  if (!isConnected) {
    return (
      <div className="flex min-h-screen flex-col">
        <Nav />
        <ConnectGate message="Authenticate to manage your profile" />
      </div>
    );
  }

  const truncated = address ? `${address.slice(0, 10)}…${address.slice(-8)}` : '';

  return (
    <div className="flex min-h-screen flex-col">
      <Nav />

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
        <header className="mb-8">
          <h1 className="font-mono text-2xl font-black tracking-tight">Settings</h1>
          <p className="mt-1 font-mono text-xs uppercase tracking-[0.15em] text-[var(--text-muted)]">
            Identity · Keys · Account
          </p>
        </header>

        <div className="flex flex-col gap-6">
          {/* Profile / identity */}
          <section className="brutal-static bg-[var(--bg-surface)] p-6">
            <div className="mb-5 flex items-center gap-2 text-[var(--accent-text)]">
              <CircleUserRound className="h-4 w-4" strokeWidth={2} aria-hidden />
              <h2 className="font-mono text-xs uppercase tracking-[0.15em]">Profile</h2>
            </div>

            {isLoading ? (
              <div className="flex justify-center py-6">
                <Spinner />
              </div>
            ) : (
              <>
                <div className="mb-5 flex items-center gap-4">
                  <Avatar seed={address ?? 'anon'} size={56} online />
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm font-black tracking-tight text-[var(--text)]">
                      {profile && address ? displayName(address, profile) : 'Unregistered'}
                    </p>
                    <p className="truncate font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      {truncated}
                    </p>
                  </div>
                </div>
                <label htmlFor="username" className="mb-2 block font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--text-muted)]">
                  Username
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    id="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="satoshi"
                    className="brutal-input flex-1 bg-[var(--bg)] px-4 py-3 font-mono text-sm text-[var(--text)]"
                  />
                  <button
                    onClick={() => handleRegister()}
                    disabled={saving || !username.trim()}
                    className="brutal-accent flex items-center justify-center gap-2 bg-black px-6 py-3 font-mono text-xs font-bold uppercase tracking-wider text-[var(--accent-text)] disabled:opacity-30"
                  >
                    {saving ? '…' : profile ? 'Update' : 'Register'}
                  </button>
                </div>
                <p className="mt-3 font-mono text-[11px] leading-relaxed text-[var(--text-faint)]">
                  {profile
                    ? 'Registered on-chain via UserRegistry. Updating re-publishes your profile.'
                    : 'Registers your username and encryption public key to the UserRegistry contract.'}
                </p>
              </>
            )}
          </section>

          {/* Encryption keys */}
          <section className="brutal-static bg-[var(--bg-surface)] p-6">
            <div className="mb-5 flex items-center gap-2 text-[var(--cyan-text)]">
              <KeyRound className="h-4 w-4" strokeWidth={2} aria-hidden />
              <h2 className="font-mono text-xs uppercase tracking-[0.15em]">Encryption Keys</h2>
            </div>

            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`h-4 w-4 ${keyActive ? 'text-[var(--accent-text)]' : 'text-[var(--amber-text)]'}`}
                strokeWidth={2}
                aria-hidden
              />
              <span className="font-mono text-sm text-[var(--text)]">
                {keyActive
                  ? 'Your published key is on this device'
                  : publishedKey
                    ? 'Your published key is not on this device'
                    : 'No key published yet. Register a username to create one'}
              </span>
            </div>

            {publishedKey && (
              <p className="mt-3 break-all border border-[var(--border)] bg-[var(--bg-inset)] p-3 font-mono text-[10px] leading-relaxed text-[var(--text-muted)]">
                {publishedKey}
              </p>
            )}

            {profile && (
              <>
                <button
                  onClick={() => handleRegister(true)}
                  disabled={saving}
                  className="brutal mt-4 flex items-center gap-2 bg-[var(--bg)] px-5 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--text)] disabled:opacity-30"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                  Rotate key
                </button>
                <p className="mt-3 font-mono text-[11px] leading-relaxed text-[var(--text-faint)]">
                  Creates a new key and publishes it. Old keys stay on this device so past messages
                  remain readable. Your contacts will be asked to accept the new key.
                </p>
              </>
            )}

            {address && (
              <KeyBackup
                address={address}
                hasKeys={keyCount > 0}
                onRestored={() => setKeyVersion((v) => v + 1)}
              />
            )}
          </section>

          {/* Appearance */}
          <section className="brutal-static bg-[var(--bg-surface)] p-6">
            <div className="mb-5 flex items-center gap-2 text-[var(--amber-text)]">
              {theme === 'light' ? <Sun className="h-4 w-4" strokeWidth={2} aria-hidden /> : <Moon className="h-4 w-4" strokeWidth={2} aria-hidden />}
              <h2 className="font-mono text-xs uppercase tracking-[0.15em]">Appearance</h2>
            </div>

            <div className="flex items-center justify-between">
              <div>
                <p className="font-mono text-sm text-[var(--text)]">Theme</p>
                <p className="mt-1 font-mono text-[11px] leading-relaxed text-[var(--text-faint)]">
                  {theme === 'light' ? 'Light mode — easier on the eyes during the day' : 'Dark mode — easier on the eyes at night'}
                </p>
              </div>
              <button
                onClick={toggleTheme}
                className="brutal flex h-10 w-10 items-center justify-center bg-[var(--bg)] text-[var(--text-muted)]"
                aria-label="Toggle theme"
              >
                {theme === 'light' ? <Moon className="h-4 w-4" strokeWidth={2} /> : <Sun className="h-4 w-4" strokeWidth={2} />}
              </button>
            </div>
          </section>

          {/* Account */}
          <section className="brutal-static bg-[var(--bg-surface)] p-6">
            <div className="mb-5 flex items-center gap-2 text-[var(--violet-text)]">
              <KeyRound className="h-4 w-4" strokeWidth={2} aria-hidden />
              <h2 className="font-mono text-xs uppercase tracking-[0.15em]">Account</h2>
            </div>

            <div className="flex flex-col gap-4">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--text-muted)]">
                  Address
                </span>
                <div className="mt-1.5 flex items-center gap-3">
                  <code className="font-mono text-sm text-[var(--text)]">{truncated}</code>
                  <button
                    onClick={copyAddress}
                    aria-label="Copy address"
                    className="text-[var(--text-muted)] transition-colors hover:text-[var(--accent-text)]"
                  >
                    {copied ? (
                      <Check className="h-4 w-4 text-[var(--accent-text)]" strokeWidth={2} />
                    ) : (
                      <Copy className="h-4 w-4" strokeWidth={2} />
                    )}
                  </button>
                </div>
              </div>

              {address && (
                <div>
                  <span className="mb-3 block font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--text-muted)]">
                    Share your address
                  </span>
                  <QrCode data={address} size={160} />
                  <InviteButton className="brutal mt-4 bg-[var(--bg)] px-5 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--text)]" />
                </div>
              )}

              <button
                onClick={() => disconnect()}
                className="brutal mt-2 flex w-fit items-center gap-2 bg-[var(--bg)] px-5 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--danger-text)]"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                Disconnect
              </button>
            </div>
          </section>

          {status && (
            <p
              role="status"
              className="brutal-static sticky bottom-4 bg-[var(--bg-inset)] p-4 font-mono text-xs text-[var(--accent-text)]"
            >
              {status}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
