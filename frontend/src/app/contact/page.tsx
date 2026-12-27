import type { Metadata } from 'next';
import { AdSense } from '@/components/ads/AdSense';
import { ContactForm } from '@/components/landing/ContactForm';
import { SiteHeader } from '@/components/marketing/SiteHeader';
import { Footer } from '@/components/landing/Footer';

export const metadata: Metadata = {
  title: 'Contact us',
  alternates: { canonical: '/contact' },
  description:
    'Get in touch with the dMessage team. Submit a bug report, feature request, partnership enquiry, or general question.',
  keywords: [
    'contact dMessage',
    'dMessage support',
    'decentralized messaging',
    'bug report',
    'feature request',
    'Stellar blockchain',
  ],
  openGraph: {
    title: 'Contact Us — dMessage',
    description:
      'Have a question or feedback? Reach out to the dMessage team. We read every message.',
    type: 'website',
  },
};

export default function ContactPage() {
  return (
    <main id="main-content" className="flex flex-col">
      <AdSense />
      <SiteHeader current="/contact" />

      {/* ── Main content ── */}
      <ContactForm />

      {/* ── FAQ strip ── */}
      <section className="relative mx-auto w-full max-w-6xl px-6 py-20">
        <h2 className="font-mono text-sm font-black uppercase tracking-[0.25em] text-[var(--text-faint)]">
          Frequently asked questions
        </h2>
        <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              q: 'How long does a reply take?',
              a: 'We aim to respond within 48 hours on business days. High-volume periods may take a little longer.',
            },
            {
              q: 'Where should I report security vulnerabilities?',
              a: 'Please do not report security issues publicly. Use this form with the topic “Security report”. SECURITY.md on GitHub explains what to include.',
            },
            {
              q: 'Can I contribute to dMessage?',
              a: 'Absolutely. Fork the repo on GitHub, open a pull request, and follow the contributing guidelines in the README.',
            },
            {
              q: 'Is dMessage available on mobile?',
              a: 'A React Native mobile app is on the roadmap. For now, the web app is fully responsive and works on mobile browsers.',
            },
            {
              q: 'Can I use dMessage on mainnet?',
              a: 'Not in this app. It runs on Stellar testnet only, so set your wallet to testnet before connecting.',
            },
            {
              q: 'Where are my messages stored?',
              a: 'Short messages are stored encrypted on the Stellar blockchain. Attachments and long messages are stored encrypted on IPFS. We keep no message database.',
            },
          ].map((faq, i) => (
            <div
              key={i}
              className="brutal bg-[var(--bg-surface)] p-6"
            >
              <h3 className="font-mono text-sm font-black tracking-tight text-[var(--text)]">
                {faq.q}
              </h3>
              <p className="mt-3 font-mono text-xs leading-relaxed text-[var(--text-muted)]">
                {faq.a}
              </p>
            </div>
          ))}
        </div>
      </section>

      <Footer />
    </main>
  );
}
