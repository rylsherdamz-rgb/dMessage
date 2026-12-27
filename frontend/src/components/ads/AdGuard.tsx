'use client';

import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';
import { isAppRoute } from '@/lib/site';
import { ADS_LOADED } from './AdSense';

/**
 * Client-side navigation keeps the current document, so an ad script loaded on
 * the landing page would keep running inside the app, next to decrypted
 * messages. Entering an app route with ads present forces a fresh document,
 * which has no ad script and is served with the strict CSP.
 */
export function AdGuard() {
  const pathname = usePathname();
  useLayoutEffect(() => {
    if (isAppRoute(pathname) && document.documentElement.dataset[ADS_LOADED]) {
      window.location.reload();
    }
  }, [pathname]);
  return null;
}
