import type { MetadataRoute } from 'next';
import { getSiteUrl } from '../lib/site';

export const dynamic = 'force-static';

/** The pages worth finding in search. Terms and Privacy are left out (they are linked from every page); sign-in and checkout are noindex. */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = getSiteUrl();
  const lastModified = new Date();
  return [
    { url: `${site}/`, lastModified, changeFrequency: 'weekly', priority: 1 },
    { url: `${site}/how-it-works/`, lastModified, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${site}/plans/`, lastModified, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${site}/contact/`, lastModified, changeFrequency: 'monthly', priority: 0.5 },
  ];
}
