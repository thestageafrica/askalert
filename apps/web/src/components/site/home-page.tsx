'use client';

/** The homepage body (H22 section 4), in the owner's order. The website settings are read once and shared by every part. */
import { useWebsite } from '../../lib/website';
import { HomeClub } from '../landing/home-club';
import { LatestPosts } from '../landing/latest-posts';
import { GetApp } from './get-app';
import { SiteHero } from './hero';
import { About, AppScreens, CategoryTiles, HowSteps, PlansSummary, QuickAnswers, TrustCards, VendorsBlock } from './home-sections';
import { PaymentsSection } from './payments-card';
import { SiteChrome } from './site-chrome';
import { CategoryMarquee, TrustCard } from './trust-strip';

export function HomePage() {
  const site = useWebsite();
  return (
    <>
      <SiteHero site={site} />
      <div className="relative bg-background pb-6">
        <TrustCard />
        <CategoryMarquee site={site} />
      </div>
      <HowSteps />
      <CategoryTiles site={site} />
      <AppScreens />
      <PaymentsSection site={site} />
      <TrustCards />
      <VendorsBlock />
      <LatestPosts />
      <HomeClub />
      <PlansSummary />
      <About />
      <QuickAnswers />
      <GetApp site={site} />
      <SiteChrome />
    </>
  );
}
