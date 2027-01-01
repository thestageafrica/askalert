import type { Metadata } from 'next';
import { SiteFooter } from '../components/landing/site-footer';
import { SiteHeader } from '../components/landing/site-header';
import { HomePage } from '../components/site/home-page';
import { quickAnswers } from '../lib/quick-answers';
import { SITE_NAME, SITE_TAGLINE, getSiteUrl } from '../lib/site';
import { shareImage } from '../lib/share-image';

const siteUrl = getSiteUrl();
const title = `${SITE_NAME} | Tell AskAlert what you need. It does the chasing.`;
const description = 'Describe the job once. Verified vendors in Lagos, Nigeria reply with offers, you compare them side by side, and you choose who to hire.';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: `${siteUrl}/` },
  openGraph: { type: 'website', url: `${siteUrl}/`, title, description, siteName: SITE_NAME, locale: 'en_NG', images: [shareImage('default')] },
  twitter: { card: 'summary_large_image', title, description, images: [shareImage('default').url] },
};

const organizationJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: SITE_NAME,
  url: `${siteUrl}/`,
  logo: `${siteUrl}/brand/askalert-icon.png`,
  description,
  areaServed: { '@type': 'City', name: 'Lagos, Nigeria' },
  slogan: SITE_TAGLINE,
};

const websiteJsonLd = { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url: `${siteUrl}/`, inLanguage: 'en-NG' };
const faqJsonLd = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: quickAnswers(false).map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) };

export default function Page() {
  return (
    <>
      {[organizationJsonLd, websiteJsonLd, faqJsonLd].map((data) => <script key={data['@type']} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />)}
      <div id="top" data-site-root className="min-h-screen bg-background text-foreground">
        <SiteHeader overHero />
        <main id="main">
          <HomePage />
        </main>
        <SiteFooter />
      </div>
    </>
  );
}
