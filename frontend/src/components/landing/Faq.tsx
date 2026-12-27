import { Plus } from 'lucide-react';

const FAQ = [
  {
    q: 'What do I need to start?',
    a: 'A Stellar wallet set to testnet, and someone to write to who has one too. You both pick a username once, which publishes the key used to encrypt messages to you.',
  },
  {
    q: 'Do I need to pay to send messages?',
    a: 'No. dMessage runs on the Stellar test network, so nothing costs real money. Our relayer usually covers the test network fee too, up to a daily limit. Beyond that, your wallet pays with free test XLM.',
  },
  {
    q: 'Which wallets work?',
    a: 'Freighter, xBull, LOBSTR and Hana. Fees can only be covered for you with Freighter and Hana; the other two need free test XLM. Set the wallet to testnet before you connect.',
  },
  {
    q: 'Can anyone read my messages?',
    a: 'Only you and the person you write to. Messages are encrypted in your browser before they are sent. The addresses involved and the time are public, because they are recorded on a blockchain.',
  },
  {
    q: 'What happens if I switch browser or device?',
    a: 'Your keys stay on the device that made them. Save an encrypted key backup in Settings, then restore it on the new device to read earlier messages.',
  },
  {
    q: 'Does it work on a phone?',
    a: 'The site does, but most wallets are browser extensions for computers. On a phone you need a wallet that works in your mobile browser.',
  },
  {
    q: 'Will my messages stay there?',
    a: 'Not for good. Stellar resets its test network from time to time, which erases usernames and messages. Keep a copy of anything you need.',
  },
  {
    q: 'Can I delete a message?',
    a: 'No. You can hide a conversation on your device, but the encrypted record stays on the blockchain.',
  },
  {
    q: 'Has it been audited?',
    a: 'Not by an independent firm. The contracts were reviewed internally and all the code is public, so treat dMessage as beta software.',
  },
];

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: FAQ.map(({ q, a }) => ({
    '@type': 'Question',
    name: q,
    acceptedAnswer: { '@type': 'Answer', text: a },
  })),
};

export function Faq() {
  return (
    <section id="faq" className="mx-auto w-full max-w-3xl px-6 pb-28">
      <h2 className="font-mono text-[length:var(--text-2xl)] font-black leading-[0.95] tracking-tight">
        Before you connect
      </h2>
      <div className="mt-10 border-t-2 border-[var(--border-strong)]">
        {FAQ.map(({ q, a }) => (
          <details key={q} className="group border-b-2 border-[var(--border-strong)]">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-mono text-sm font-bold text-[var(--text)] hover:text-[var(--accent-text)] [&::-webkit-details-marker]:hidden">
              {q}
              <Plus
                className="h-4 w-4 shrink-0 text-[var(--accent-text)] transition-transform group-open:rotate-45"
                aria-hidden
              />
            </summary>
            <p className="pb-6 pr-8 font-mono text-sm leading-relaxed text-[var(--text-muted)]">
              {a}
            </p>
          </details>
        ))}
      </div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD).replace(/</g, '\\u003c') }}
      />
    </section>
  );
}
