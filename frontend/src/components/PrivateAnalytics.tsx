'use client';

import { Analytics } from '@vercel/analytics/react';

/**
 * Page-view analytics with wallet addresses and query strings removed. Without
 * this, every `/conversation/G…` view would tell the analytics provider who is
 * talking to whom.
 */
export function PrivateAnalytics() {
  return (
    <Analytics
      beforeSend={(event) => {
        const url = new URL(event.url);
        url.search = '';
        url.hash = '';
        url.pathname = url.pathname.replace(/^\/(conversation|invite)\/.*$/, '/$1/[address]');
        return { ...event, url: url.toString() };
      }}
    />
  );
}
