'use client';

import { BadgeCheck } from 'lucide-react';

/** Lets two people confirm out-of-band that nobody swapped their keys. */
export function SafetyPanel({
  peerName,
  number,
  verified,
  onSetVerified,
}: {
  peerName: string;
  number: string | null;
  verified: boolean;
  onSetVerified: (verified: boolean) => void;
}) {
  return (
    <section
      aria-label="Safety number"
      className="border-b-2 border-[var(--border)] bg-[var(--bg-inset)] px-3 py-4 sm:px-5"
    >
      <h2 className="font-mono text-xs font-black text-[var(--text)]">
        Safety number with {peerName}
      </h2>
      {number ? (
        <>
          <p
            data-testid="safety-number"
            className="mt-3 max-w-sm font-mono text-sm leading-relaxed tracking-wider text-[var(--accent-text)]"
          >
            {number}
          </p>
          <p className="mt-3 max-w-xl font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">
            Compare this in person or on a call. If both of you see the same number, no one has
            swapped your keys.
          </p>
          <button
            onClick={() => onSetVerified(!verified)}
            className="brutal mt-3 flex items-center gap-2 bg-[var(--bg)] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--text)]"
          >
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
            {verified ? 'Clear verification' : 'Mark as verified'}
          </button>
        </>
      ) : (
        <p className="mt-2 font-mono text-[11px] text-[var(--text-muted)]">
          Available once both of you have published an encryption key.
        </p>
      )}
    </section>
  );
}
