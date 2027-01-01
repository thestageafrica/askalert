import type { Metadata } from 'next';
import { SiteFooter } from '../../components/landing/site-footer';
import { SiteHeader } from '../../components/landing/site-header';
import { HowItWorksPage } from '../../components/site/how-it-works-page';
import { SITE_NAME, getSiteUrl } from '../../lib/site';
import { shareImage } from '../../lib/share-image';

const siteUrl = getSiteUrl();
const title = 'How AskAlert works';
const description = 'Ask once, compare offers from checked vendors in Lagos, Nigeria, then pick and pay. How payment, vendor checks, privacy and problems work.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: `${siteUrl}/how-it-works/` },
  openGraph: { type: 'article', url: `${siteUrl}/how-it-works/`, title: `${title} | ${SITE_NAME}`, description, siteName: SITE_NAME, locale: 'en_NG', images: [shareImage('how-it-works')] },
  twitter: { card: 'summary_large_image', title: `${title} | ${SITE_NAME}`, description, images: [shareImage('how-it-works').url] },
};

export default function Page() {
  return (
    <div data-site-root className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main id="main">
        <HowItWorksPage />
      </main>
      <SiteFooter />
    </div>
  );
}
