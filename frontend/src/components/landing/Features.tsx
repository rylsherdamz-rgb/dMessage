'use client';

import { Reveal } from './Reveal';
import {
  Lock,
  Wallet,
  Globe,
  Link2,
  Zap,
  Code2,
  type LucideIcon,
} from 'lucide-react';

type Feature = {
  no: string;
  title: string;
  body: string;
  Icon: LucideIcon;
  accent: string;
};

const FEATURES: Feature[] = [
  {
    no: '01',
    title: 'End-to-End Encrypted',
    body: 'ECDH P-256 key exchange with AES-256-GCM. Messages are encrypted in your browser, and only you and the recipient hold the keys.',
    Icon: Lock,
    accent: 'var(--accent-text)',
  },
  {
    no: '02',
    title: 'Wallet Identity',
    body: 'No emails, no passwords. Your Stellar wallet is your identity. Connect Freighter, xBull, LOBSTR or Hana.',
    Icon: Wallet,
    accent: 'var(--cyan-text)',
  },
  {
    no: '03',
    title: 'No Message Database',
    body: 'Encrypted messages live on the Stellar blockchain. Larger ones and attachments go to IPFS, encrypted. There is no company database of your chats to breach.',
    Icon: Globe,
    accent: 'var(--violet-text)',
  },
  {
    no: '04',
    title: 'Safety Numbers',
    body: 'Compare a 60-digit number with your contact to confirm nobody swapped your keys. If a key changes later, sending pauses until you approve it.',
    Icon: Link2,
    accent: 'var(--amber-text)',
  },
  {
    no: '05',
    title: 'Sponsored Fees',
    body: 'A relayer can pay the network fee for you, so a new Freighter or Hana wallet can start chatting without any XLM. You only sign.',
    Icon: Zap,
    accent: 'var(--accent-text)',
  },
  {
    no: '06',
    title: 'Fully Open Source',
    body: 'The contracts, the website and the encryption code are all public. Read them, run them yourself, or tell us what we got wrong.',
    Icon: Code2,
    accent: 'var(--cyan-text)',
  },
];

export function Features() {
  return (
    <section id="features" className="relative mx-auto w-full max-w-6xl px-6 py-28">
      <Reveal>
        <div className="flex items-center gap-3">
          <span className="status-dot bg-[var(--accent)] text-[var(--accent-text)]" />
          <span className="font-mono text-xs uppercase tracking-[0.3em] text-[var(--text-muted)]">
            Why dMessage
          </span>
        </div>
        <h2 className="mt-5 max-w-2xl font-mono text-[length:var(--text-2xl)] font-black leading-[0.95] tracking-tight">
          Private by default.
          <br />
          <span className="text-stroke-accent">Yours by design.</span>
        </h2>
      </Reveal>

      <div className="mt-14 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f, i) => (
          <Reveal key={f.no} delay={(i % 3) * 0.08}>
            <article className="brutal group h-full bg-[var(--bg-surface)] p-6">
              <div className="flex items-start justify-between">
                <f.Icon
                  className="h-6 w-6 transition-transform duration-300 group-hover:-translate-y-0.5"
                  style={{ color: f.accent }}
                  strokeWidth={2}
                  aria-hidden
                />
                <span
                  className="font-mono text-xs font-black tracking-widest"
                  style={{ color: f.accent }}
                >
                  {f.no}
                </span>
              </div>
              <h3 className="mt-6 font-mono text-base font-black tracking-tight text-[var(--text)]">
                {f.title}
              </h3>
              <p className="mt-3 font-mono text-xs leading-relaxed text-[var(--text-muted)]">
                {f.body}
              </p>
            </article>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
