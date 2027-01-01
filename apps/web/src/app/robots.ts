import type { MetadataRoute } from 'next';
import { getSiteUrl } from '../lib/site';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  const site = getSiteUrl();
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/app/', '/offline', '/design-system', '/blog/preview/'],
    },
    // The others are made by functions, so a new post or product needs no new build. Each is empty while its switch is off.
    sitemap: [`${site}/sitemap.xml`, `${site}/blog/sitemap.xml`, `${site}/export/sitemap.xml`, `${site}/import/sitemap.xml`],
  };
}
