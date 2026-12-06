'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode } from 'react';
import { leadsUnlocked } from '@askalert/db';
import { Logo, cn } from '@askalert/ui';
import { useMode } from '../../lib/auth/mode-provider';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { MockDataBanner } from '../dev/mock-data-banner';
import { VendorBottomNav } from './vendor-bottom-nav';

const NAV = [
  { href: '/vendor/', label: 'Home', match: (p: string) => p === '/vendor' || p === '/vendor/' },
  {
    href: '/vendor/leads/',
    label: 'Leads',
    match: (p: string) => p.startsWith('/vendor/leads'),
  },
  {
    href: '/vendor/quotes/',
    label: 'Quotes',
    match: (p: string) => p.startsWith('/vendor/quotes'),
  },
  {
    href: '/vendor/bookings/',
    label: 'Bookings',
    match: (p: string) => p.startsWith('/vendor/bookings'),
  },
  {
    href: '/vendor/earnings/',
    label: 'Earnings',
    match: (p: string) => p.startsWith('/vendor/earnings'),
  },
] as const;

export function VendorAppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || '/vendor/';
  const { switchTo } = useMode();
  const { openLeads, draft, usingMockFallback: mockLeads } = useVendorStore();
  const { usingMockFallback: mockPlan } = usePlanStore();
  const onboarding = pathname.startsWith('/vendor/onboarding');
  const mockSurfaces = [
    mockLeads ? 'vendor demo mode' : null,
    mockPlan ? 'plan store' : null,
  ].filter((label): label is string => Boolean(label));
  const showMockBanner = webSupabaseEnabled() && mockSurfaces.length > 0;

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-surface-subtle lg:bg-[radial-gradient(90%_50%_at_50%_-10%,_color-mix(in_srgb,var(--orange-500)_10%,transparent),_transparent_55%),linear-gradient(180deg,var(--surface-subtle)_0%,color-mix(in_srgb,var(--navy-950)_3%,var(--surface-subtle))_100%)]">
      <MockDataBanner active={showMockBanner} surfaces={mockSurfaces} />
      <header className="sticky top-0 z-30 border-b border-border/60 bg-card/90 backdrop-blur-md pt-[max(0.35rem,env(safe-area-inset-top))] lg:shadow-[0_10px_40px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
        <div className="hidden h-0.5 w-full bg-gradient-to-r from-navy-950 via-orange-500 to-orange-400 lg:block" aria-hidden />
        <div className="mx-auto flex h-12 max-w-5xl items-center gap-3 px-4 lg:h-14 lg:px-8">
          <Link href="/vendor/" className="shrink-0">
            <Logo className="h-7 w-auto" />
          </Link>
          <p className="hidden text-xs font-bold uppercase tracking-wide text-orange-text sm:block">
            Vendor
          </p>
          <div className="ml-auto flex items-center gap-2">
            <span className="rounded-full border border-border/70 bg-card-muted px-2.5 py-1 text-[10px] font-bold uppercase text-muted-foreground">
              {draft.status.replace('_', ' ')}
            </span>
            <button
              type="button"
              className="min-h-10 rounded-full px-3 text-xs font-bold text-orange-700"
              onClick={() => switchTo('buyer')}
            >
              Buyer mode
            </button>
          </div>
        </div>
        {!onboarding ? (
          <nav
            aria-label="Vendor"
            className="mx-auto hidden max-w-5xl gap-1 overflow-x-auto px-2 pb-2 lg:flex lg:px-8"
          >
            {NAV.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'relative min-h-10 shrink-0 rounded-full px-3.5 text-sm font-bold transition',
                    active
                      ? 'bg-navy-950 text-surface'
                      : 'text-muted-foreground hover:bg-navy-950/5 hover:text-foreground',
                  )}
                  aria-current={active ? 'page' : undefined}
                >
                  <span className="inline-flex min-h-10 items-center gap-1.5">
                    {item.label}
                    {item.label === 'Leads' && openLeads > 0 && leadsUnlocked(draft.status) ? (
                      <span className="rounded-full bg-orange-500 px-1.5 text-[10px] text-navy-900">
                        {openLeads}
                      </span>
                    ) : null}
                  </span>
                </Link>
              );
            })}
            <Link
              href="/vendor/services/"
              className={cn(
                'min-h-10 shrink-0 rounded-full px-3.5 text-sm font-bold',
                pathname.startsWith('/vendor/services')
                  ? 'bg-navy-950 text-surface'
                  : 'text-muted-foreground hover:bg-navy-950/5',
              )}
            >
              <span className="inline-flex min-h-10 items-center">Services</span>
            </Link>
            <Link
              href="/vendor/availability/"
              className={cn(
                'min-h-10 shrink-0 rounded-full px-3.5 text-sm font-bold',
                pathname.startsWith('/vendor/availability')
                  ? 'bg-navy-950 text-surface'
                  : 'text-muted-foreground hover:bg-navy-950/5',
              )}
            >
              <span className="inline-flex min-h-10 items-center">Hours</span>
            </Link>
            <Link
              href="/vendor/profile/"
              className={cn(
                'min-h-10 shrink-0 rounded-full px-3.5 text-sm font-bold',
                pathname.startsWith('/vendor/profile')
                  ? 'bg-navy-950 text-surface'
                  : 'text-muted-foreground hover:bg-navy-950/5',
              )}
            >
              <span className="inline-flex min-h-10 items-center">Profile</span>
            </Link>
          </nav>
        ) : null}
      </header>

      <div className="mx-auto w-full max-w-lg px-4 py-6 pb-28 lg:max-w-5xl lg:px-8 lg:py-8 lg:pb-8">
        {children}
      </div>
      <VendorBottomNav />
    </div>
  );
}
