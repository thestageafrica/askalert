import type { Metadata } from 'next';
import { shareImage } from '../../lib/share-image';
import { PlansPageView } from '../../components/landing/plans-page-view';
import { SITE_NAME, getSiteUrl } from '../../lib/site';

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  title: 'Plans',
  description:
    'AskAlert plans for buyers and vendors in Lagos, Nigeria: monthly prices, allowances and what you save on longer terms.',
  alternates: { canonical: `${siteUrl}/plans/` },
  openGraph: {
    url: `${siteUrl}/plans/`,
    images: [shareImage('plans')],
    title: `Plans | ${SITE_NAME}`,
    description:
      'Monthly prices and allowances for buyers and vendors, in plain English.',
  },
  twitter: { card: 'summary_large_image', images: [shareImage('plans').url] },
};

export default function PlansPage() {
  return <PlansPageView />;
}
