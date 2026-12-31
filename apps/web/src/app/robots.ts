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
    // The second one is made by the blog's function, so a new post needs no new build.
    sitemap: [`${site}/sitemap.xml`, `${site}/blog/sitemap.xml`],
  };
}
