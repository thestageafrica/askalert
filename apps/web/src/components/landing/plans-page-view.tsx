'use client';

import Link from '../site/site-link';
import { useEffect, useState } from 'react';
import { getSeedSitePage, type PublicPageHeader } from '@askalert/db';
import { Accordion, Button, Container, Section } from '@askalert/ui';
import { chatExplainer, plansFaqItems } from '../../lib/plan-marketing';
import { usePublicPlans } from '../../lib/public-plans';
import { loadPublicSitePage } from '../../lib/site-pages';
import { PublicPageHero } from '../public/public-page-hero';
import { PublicPlanCards } from './public-plans';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

export function PlansPageView() {
  const { plans, reload } = usePublicPlans();
  const [header, setHeader] = useState<PublicPageHeader>(() => getSeedSitePage('header'));

  useEffect(() => {
    let cancelled = false;
    void loadPublicSitePage('header').then((next) => {
      if (!cancelled) {
        setHeader(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main>
        <PublicPageHero
          header={{ ...header, minHeightPx: Math.max(header.minHeightPx, 320) }}
          eyebrow="Plans"
          title={
            <>
              Ask freely.
              <span className="mt-2 block text-orange-400">Upgrade when you need more.</span>
            </>
          }
          description="Compare what each plan gives you every month, and save when you pay for several months."
        >
          <div className="flex flex-wrap gap-3">
            <Button href="/app" size="lg">
              Open the app
            </Button>
            <Button
              href="#vendor-plans"
              variant="secondary"
              size="lg"
              className="border-surface/25 bg-surface/10 text-surface hover:bg-surface/15"
            >
              See vendor plans
            </Button>
          </div>
        </PublicPageHero>

        <div className="bg-background">
          <Container width="xl">
            <Section
              eyebrow="Buyers"
              title="Plans for buyers"
              description="Allowances reset at the start of each month."
            >
              <PublicPlanCards mode="buyer" plans={plans} onRetry={reload} />
            </Section>
          </Container>
        </div>

        <div className="bg-surface-subtle dark:bg-navy-950/50">
          <Container width="xl">
            <Section
              eyebrow="Chat"
              title="What chat means here"
              description="Two ways to talk. Each plan above says which it includes."
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-[1.75rem] border border-border/70 bg-card p-6 shadow-sm">
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-700 dark:text-orange-400">
                    In the app
                  </p>
                  <h3 className="mt-2 text-xl font-extrabold">{chatExplainer.inApp.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                    {chatExplainer.inApp.body}
                  </p>
                </div>
                <div className="relative overflow-hidden rounded-[1.75rem] border border-orange-400/35 bg-navy-950 p-6 text-surface shadow-[0_16px_40px_var(--glow-orange)]">
                  <div
                    className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_var(--glow-orange),_transparent_55%)]"
                    aria-hidden
                  />
                  <div className="relative">
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
                      On WhatsApp
                    </p>
                    <h3 className="mt-2 text-xl font-extrabold">{chatExplainer.whatsapp.title}</h3>
                    <p className="mt-3 text-sm leading-relaxed text-surface/75">
                      {chatExplainer.whatsapp.body}
                    </p>
                  </div>
                </div>
              </div>
            </Section>
          </Container>
        </div>

        <div className="bg-background">
          <Container width="xl">
            <Section
              id="vendor-plans"
              eyebrow="Vendors"
              title="Plans for vendors"
              description="Get matched leads without paying for ads."
            >
              <PublicPlanCards mode="vendor" plans={plans} onRetry={reload} />
              <Link
                href="/#vendors"
                className="mt-4 inline-flex min-h-11 items-center text-sm font-bold text-orange-700 underline-offset-4 hover:underline dark:text-orange-400"
              >
                Why vendors join AskAlert
              </Link>
            </Section>
          </Container>
        </div>

        <div className="bg-surface-subtle dark:bg-navy-950/50">
          <Container width="xl">
            <Section
              eyebrow="Questions"
              title="Plans FAQ"
              description="Short answers before you upgrade."
            >
              <Accordion items={[...plansFaqItems]} />
              <p className="mt-8 text-sm text-muted-foreground">
                Still unsure?{' '}
                <Link href="/contact" className="font-bold text-orange-700 underline-offset-4 hover:underline dark:text-orange-400">
                  Contact us
                </Link>{' '}
                or{' '}
                <Link href="/#faq" className="font-bold text-orange-700 underline-offset-4 hover:underline dark:text-orange-400">
                  read the main FAQ
                </Link>
                .
              </p>
            </Section>
          </Container>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
