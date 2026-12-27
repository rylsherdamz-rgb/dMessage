import type { MetadataRoute } from 'next';
import { APP_ROUTES, SITE_URL } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    // Invite pages stay crawlable so chat apps can render a link preview; they
    // are marked noindex instead.
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', ...APP_ROUTES.filter((r) => r !== '/invite')],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
