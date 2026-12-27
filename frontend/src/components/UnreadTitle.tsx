'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useUnreadCount } from '@/hooks/useUnread';

/** Prefixes the page's own title with the unread count, e.g. "(3) Settings". */
export function UnreadTitle() {
  const { data: total = 0 } = useUnreadCount();
  const pathname = usePathname();

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\) /, '');
    const next = total > 0 ? `(${total > 99 ? '99+' : total}) ${base}` : base;
    if (next !== document.title) document.title = next;
  }, [total, pathname]);

  return null;
}
