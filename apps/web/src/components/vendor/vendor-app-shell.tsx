'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { leadsUnlocked } from '@askalert/db';
import { Logo, cn } from '@askalert/ui';
import { useMode } from '../../lib/auth/mode-provider';
import { CHAT_BODY, CHAT_LOCK } from '../../lib/chat/chat-lock';
import { useAuth } from '../../lib/auth/auth-provider';
import { usePlanStore } from '../../lib/app/plan-store';
import { useUnreadTotal } from '../../lib/app/use-unread-total';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { useVendorNotificationsStore } from '../../lib/vendor/vendor-notifications-store';
import { useOtherModeUnread } from '../../lib/app/use-other-mode-unread';
import { useModeAvatar } from '../../lib/app/use-mode-avatar';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { MockDataBanner } from '../dev/mock-data-banner';
import { Avatar } from '../app/avatar';
import { VendorBottomNav } from './vendor-bottom-nav';
import { VendorPlanMenuCard } from './vendor-plan-pill';
import { Announcements } from '../app/announcements';
import { TwoFactorBanner } from '../auth/two-factor-banner';

const PRIMARY_NAV = [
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
    href: '/vendor/chat/',
    label: 'Chat',
    match: (p: string) => p.startsWith('/vendor/chat'),
  },
  {
    href: '/vendor/bookings/',
    label: 'Bookings',
    match: (p: string) => p.startsWith('/vendor/bookings'),
  },
] as const;

const MORE_NAV = [
  { href: '/vendor/earnings/', label: 'Earnings', match: (p: string) => p.startsWith('/vendor/earnings') },
  { href: '/vendor/disputes/', label: 'Dispute/Support', match: (p: string) => p.startsWith('/vendor/disputes') },
  { href: '/vendor/services/', label: 'Services', match: (p: string) => p.startsWith('/vendor/services') },
  {
    href: '/vendor/availability/',
    label: 'Hours',
    match: (p: string) => p.startsWith('/vendor/availability'),
  },
  { href: '/vendor/profile/', label: 'Profile', match: (p: string) => p.startsWith('/vendor/profile') },
  { href: '/vendor/plan/', label: 'Plan', match: (p: string) => p.startsWith('/vendor/plan') },
] as const;

export function VendorAppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || '/vendor/';
  const { switchTo } = useMode();
  const { user, profile, ready: authReady, signOut } = useAuth();
  const { photoUrl } = useModeAvatar('vendor');
  const { openLeads, draft, profileId, usingMockFallback: mockLeads } = useVendorStore();
  const { usingMockFallback: mockPlan, planName, ready: planReady } = usePlanStore();
  const { chatRemaining, chatLimit, chatLabel } = useVendorPlanAllowances();
  const { unreadCount: notifUnread } = useVendorNotificationsStore();
  const buyerUnread = useOtherModeUnread('buyer');
  const onboarding = pathname.startsWith('/vendor/onboarding');
  // Open chat threads are a dedicated composer — no app chrome on mobile (buyer pattern).
  const chatThread = pathname.startsWith('/vendor/chat/open');
  const chatUnread = useUnreadTotal('vendor', pathname);
  const [moreOpen, setMoreOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const avatarRef = useRef<HTMLDivElement>(null);

  const mockSurfaces = [
    mockLeads ? 'vendor demo mode' : null,
    mockPlan ? 'plan store' : null,
  ].filter((label): label is string => Boolean(label));
  const showMockBanner = webSupabaseEnabled() && mockSurfaces.length > 0 && !chatThread;
  const moreActive = MORE_NAV.some((item) => item.match(pathname));

  const displayName =
    draft.displayName.trim() ||
    draft.businessName.trim() ||
    profile?.displayName ||
    user?.email ||
    'Vendor';

  useEffect(() => {
    if (!moreOpen && !avatarOpen) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!moreRef.current?.contains(target)) setMoreOpen(false);
      if (!avatarRef.current?.contains(target)) setAvatarOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreOpen(false);
        setAvatarOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen, avatarOpen]);

  return (
    <div className={cn('overflow-x-hidden bg-surface-subtle lg:bg-[radial-gradient(90%_50%_at_50%_-10%,_color-mix(in_srgb,var(--orange-500)_10%,transparent),_transparent_55%),linear-gradient(180deg,var(--surface-subtle)_0%,color-mix(in_srgb,var(--navy-950)_3%,var(--surface-subtle))_100%)]', chatThread ? CHAT_LOCK : 'relative min-h-screen')}>
      <MockDataBanner active={showMockBanner} surfaces={mockSurfaces} />

      {!chatThread ? (
        <header className="sticky top-0 z-30 border-b border-border/60 bg-card/90 backdrop-blur-md pt-[max(0.35rem,env(safe-area-inset-top))] lg:shadow-[0_10px_40px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
          <div className="hidden h-0.5 w-full bg-gradient-to-r from-navy-950 via-orange-500 to-orange-400 lg:block" aria-hidden />
          <div className="mx-auto flex h-12 max-w-5xl items-center gap-3 px-4 lg:h-14 lg:px-8">
            <Link href="/vendor/" className="shrink-0" aria-label="AskAlert vendor home">
              <Logo className="h-7 w-auto" />
            </Link>
            <p className="hidden text-xs font-bold uppercase tracking-wide text-orange-text sm:block">
              Vendor
            </p>

            {/* Desktop: plan pill */}
            {planReady ? (
              <Link
                href="/vendor/plan/"
                className="hidden shrink-0 items-center gap-2 rounded-full border border-orange-500/25 bg-orange-500/10 px-3 py-2 text-xs font-bold text-orange-800 transition hover:bg-orange-500/15 xl:inline-flex"
                aria-label={`Plan: ${planName}. Chat: ${chatLabel}`}
              >
                <span>{planName}</span>
                {chatLimit > 0 ? (
                  <span className="rounded-full bg-orange-500 px-2 py-0.5 text-[10px] text-navy-900">
                    {chatRemaining} of {chatLimit} left
                  </span>
                ) : null}
              </Link>
            ) : null}

            <div className="ml-auto flex items-center gap-1">
              {/* Notification bell */}
              <Link
                href="/vendor/notifications/"
                className="relative flex min-h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition hover:bg-navy-950/5 hover:text-foreground"
                aria-label={notifUnread > 0 ? `${notifUnread} unread notifications` : 'Notifications'}
              >
                <BellIcon />
                {notifUnread > 0 ? (
                  <span className="absolute right-1.5 top-1.5 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-orange-500 px-1 text-[9px] font-extrabold text-navy-900">
                    {notifUnread > 9 ? '9+' : notifUnread}
                  </span>
                ) : null}
              </Link>

              {/* Avatar menu */}
              <div className="relative" ref={avatarRef}>
                <button
                  type="button"
                  className="flex min-h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-navy-950 text-xs font-extrabold text-surface transition hover:bg-navy-800"
                  aria-expanded={avatarOpen}
                  aria-haspopup="menu"
                  aria-label="Account menu"
                  onClick={() => setAvatarOpen((o) => !o)}
                >
                  <Avatar name={displayName} photoUrl={photoUrl} size="md" className="size-10 rounded-full" />
                </button>
                {avatarOpen ? (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-50 mt-1 min-w-[14rem] overflow-hidden rounded-2xl border border-border/60 bg-card py-1 shadow-lg"
                  >
                    <div className="border-b border-border/60 px-4 py-3">
                      <p className="truncate text-sm font-extrabold text-foreground">
                        {displayName}
                      </p>
                      <p className="text-[11px] text-muted-foreground">Vendor</p>
                    </div>
                    {[
                      { href: '/vendor/profile/', label: 'Profile' },
                      { href: '/vendor/plan/', label: 'Plans and credits' },
                    ].map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        className="flex min-h-11 items-center px-4 text-sm font-semibold text-muted-foreground transition hover:bg-navy-950/5 hover:text-foreground"
                        onClick={() => setAvatarOpen(false)}
                      >
                        {item.label}
                      </Link>
                    ))}
                    <button
                      type="button"
                      role="menuitem"
                      className="flex min-h-11 w-full items-center px-4 text-sm font-semibold text-muted-foreground transition hover:bg-navy-950/5 hover:text-foreground"
                      onClick={() => { setAvatarOpen(false); switchTo('buyer'); }}
                    >
                      <span className="flex items-center gap-2">
                        Switch to Buyer mode
                        {buyerUnread > 0 ? (
                          <span className="size-2 rounded-full bg-orange-500" aria-label={`${buyerUnread} unread in buyer`} />
                        ) : null}
                      </span>
                    </button>
                    <div className="border-t border-border/60">
                      <button
                        type="button"
                        role="menuitem"
                        className="flex min-h-11 w-full items-center px-4 text-sm font-semibold text-danger transition hover:bg-danger/5"
                        onClick={() => { setAvatarOpen(false); void signOut(false); }}
                      >
                        Sign out
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {!onboarding ? (
            <nav
              aria-label="Vendor"
              className="mx-auto hidden max-w-5xl flex-wrap items-center gap-1 px-2 pb-2 lg:flex lg:px-8"
            >
              {PRIMARY_NAV.map((item) => {
                const active = item.match(pathname);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      'relative min-h-10 shrink-0 rounded-full px-3 text-sm font-bold transition',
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
                          {openLeads > 9 ? '9+' : openLeads}
                        </span>
                      ) : null}
                      {item.label === 'Chat' && chatUnread > 0 ? (
                        <span className="rounded-full bg-orange-500 px-1.5 text-[10px] text-navy-900">
                          {chatUnread > 9 ? '9+' : chatUnread}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                );
              })}
              <div className="relative" ref={moreRef}>
                <button
                  type="button"
                  className={cn(
                    'min-h-10 shrink-0 rounded-full px-3.5 text-sm font-bold transition',
                    moreActive || moreOpen
                      ? 'bg-navy-950 text-surface'
                      : 'text-muted-foreground hover:bg-navy-950/5 hover:text-foreground',
                  )}
                  aria-expanded={moreOpen}
                  aria-haspopup="menu"
                  onClick={() => setMoreOpen((open) => !open)}
                >
                  <span className="inline-flex min-h-10 items-center">More</span>
                </button>
                {moreOpen ? (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-50 mt-1 min-w-[13rem] overflow-hidden rounded-2xl border border-border/60 bg-card py-1 shadow-lg"
                  >
                    {MORE_NAV.map((item) => {
                      const active = item.match(pathname);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          className={cn(
                            'flex min-h-11 items-center px-4 text-sm font-bold transition',
                            active
                              ? 'bg-navy-950/5 text-foreground'
                              : 'text-muted-foreground hover:bg-navy-950/5 hover:text-foreground',
                          )}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setMoreOpen(false)}
                        >
                          {item.label}
                        </Link>
                      );
                    })}
                    {/* Plan summary card at the bottom of the More menu */}
                    <VendorPlanMenuCard />
                  </div>
                ) : null}
              </div>
            </nav>
          ) : null}
        </header>
      ) : null}

      <TwoFactorBanner />
      <Announcements mode="vendor" />

      <div
        className={cn(
          'mx-auto w-full',
          chatThread
            ? CHAT_BODY
            : 'max-w-lg px-4 py-6 pb-28 md:max-w-3xl md:px-6 lg:max-w-5xl lg:px-8 lg:py-8 lg:pb-8',
        )}
      >
        {children}
      </div>

      {!chatThread && !onboarding ? <VendorBottomNav chatUnread={chatUnread} /> : null}

      {!chatThread && !onboarding ? <VendorDesktopFooter /> : null}
    </div>
  );
}

function VendorDesktopFooter() {
  return (
    <footer className="mt-auto hidden border-t border-border/70 bg-card lg:block">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-8 py-6">
        <p className="text-xs text-muted-foreground">AskAlert · Lagos, Nigeria</p>
        <div className="flex flex-wrap gap-4 text-xs font-semibold text-muted-foreground">
          <Link href="/terms/" className="hover:text-foreground">Terms</Link>
          <Link href="/privacy/" className="hover:text-foreground">Privacy</Link>
          <Link href="/contact/" className="hover:text-foreground">Help</Link>
        </div>
      </div>
    </footer>
  );
}

function BellIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
