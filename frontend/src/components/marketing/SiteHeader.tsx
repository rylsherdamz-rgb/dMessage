import Link from 'next/link';

const LINKS = [
  { label: 'Security', href: '/security' },
  { label: 'About', href: '/about' },
  { label: 'Contact', href: '/contact' },
  { label: 'App', href: '/dashboard' },
];

/** Top navigation for the public content pages. */
export function SiteHeader({ current }: { current?: string }) {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b-2 border-[var(--border-strong)] bg-[var(--bg)]/90 px-4 py-3 backdrop-blur-md sm:px-6">
      <Link href="/" className="flex shrink-0 items-center gap-2.5">
        <div className="h-5 w-5 bg-[var(--accent)]" />
        <span className="hidden font-mono text-base font-black tracking-tight text-[var(--text)] sm:inline">
          dMessage
        </span>
      </Link>
      <nav className="flex items-center gap-4 sm:gap-5" aria-label="Site navigation">
        {LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            aria-current={current === l.href ? 'page' : undefined}
            className={`font-mono text-[11px] uppercase tracking-[0.12em] transition-colors hover:text-[var(--accent-text)] sm:text-xs sm:tracking-[0.2em] ${
              current === l.href ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
            }`}
          >
            {l.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
