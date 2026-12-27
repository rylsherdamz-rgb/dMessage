import type { ReactNode } from 'react';
import { AdSense } from '@/components/ads/AdSense';
import { Footer } from '@/components/landing/Footer';
import { SiteHeader } from './SiteHeader';

/** Layout for long-form public pages. */
export function ProsePage({
  path,
  title,
  intro,
  children,
}: {
  path: string;
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <main id="main-content" className="flex flex-col">
      <AdSense />
      <SiteHeader current={path} />
      <article className="mx-auto w-full max-w-3xl px-6 py-16 md:py-24">
        <h1 className="font-mono text-[length:var(--text-2xl)] font-black leading-tight tracking-tight">
          {title}
        </h1>
        <p className="mt-6 font-mono text-sm leading-relaxed text-[var(--text-muted)]">{intro}</p>
        {children}
      </article>
      <Footer />
    </main>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="font-mono text-lg font-black tracking-tight">{title}</h2>
      <div className="mt-4 flex flex-col gap-4 font-mono text-sm leading-relaxed text-[var(--text-muted)] [&_a]:text-[var(--accent-text)] [&_a]:underline [&_li]:mt-2 [&_strong]:text-[var(--text)] [&_ul]:list-disc [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}
