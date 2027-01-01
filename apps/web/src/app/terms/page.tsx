import type { Metadata } from 'next';
import { shareImage } from '../../lib/share-image';
import { SEED_TERMS_PAGE } from '@askalert/db';
import { LegalPageView } from '../../components/public/legal-page-view';
import { getSiteUrl } from '../../lib/site';

const siteUrl = getSiteUrl();
const seed = SEED_TERMS_PAGE;

export const metadata: Metadata = {
  title: seed.metaTitle,
  description: seed.metaDescription,
  alternates: { canonical: `${siteUrl}/terms/` },
  openGraph: {
    url: `${siteUrl}/terms/`,
    images: [shareImage('default')],
    title: `${seed.metaTitle} | AskAlert`,
    description: seed.metaDescription,
  },
  twitter: { card: 'summary_large_image', images: [shareImage('default').url] },
  robots: seed.draftBanner.enabled ? { index: false, follow: true } : undefined,
};

export default function TermsPage() {
  return <LegalPageView slug="terms" />;
}
