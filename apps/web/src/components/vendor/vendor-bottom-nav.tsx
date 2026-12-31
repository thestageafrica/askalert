'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { leadsUnlocked } from '@askalert/db';
import { cn } from '@askalert/ui';
import { useVendorStore } from '../../lib/vendor/vendor-store';

type NavItem = {
  href: string;
  label: string;
  match: (path: string) => boolean;
  icon: (active: boolean) => ReactNode;
  badge?: number;
};

export function VendorBottomNav({ chatUnread = 0 }: { chatUnread?: number }) {
  const pathname = usePathname() || '/vendor/';
  const { openLeads, draft } = useVendorStore();
  const unlocked = leadsUnlocked(draft.status);
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    lastY.current = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY.current;
      if (y < 24) {
        setHidden(false);
      } else if (delta > 8) {
        setHidden(true);
      } else if (delta < -8) {
        setHidden(false);
      }
      lastY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Open chat composer is chrome-free; onboarding has its own flow.
  if (pathname.startsWith('/vendor/chat/open') || pathname.startsWith('/vendor/onboarding')) {
    return null;
  }

  const left: NavItem[] = [
    {
      href: '/vendor/',
      label: 'Home',
      match: (path) => path === '/vendor' || path === '/vendor/',
      icon: (active) => <HomeIcon active={active} />,
    },
    {
      href: '/vendor/bookings/',
      label: 'Bookings',
      match: (path) => path.startsWith('/vendor/bookings'),
      icon: (active) => <BookingsIcon active={active} />,
    },
  ];

  const right: NavItem[] = [
    {
      href: '/vendor/chat/',
      label: 'Chat',
      match: (path) => path.startsWith('/vendor/chat'),
      icon: (active) => <ChatIcon active={active} />,
      badge: chatUnread > 0 ? chatUnread : undefined,
    },
    {
      href: '/vendor/menu/',
      label: 'Menu',
      match: (path) =>
        path.startsWith('/vendor/menu') ||
        path.startsWith('/vendor/profile') ||
        path.startsWith('/vendor/services') ||
        path.startsWith('/vendor/earnings') ||
        path.startsWith('/vendor/disputes') ||
        path.startsWith('/vendor/plan') ||
        path.startsWith('/vendor/availability'),
      icon: (active) => <MenuIcon active={active} />,
    },
  ];

  const leadBadge = unlocked && openLeads > 0 ? openLeads : 0;

  return (
    <nav
      data-bottom-nav
      aria-label="Vendor app"
      className={cn(
        'fixed inset-x-0 bottom-0 z-40 px-3 transition-transform duration-300 ease-out lg:hidden',
        // A lead has its own buttons at the bottom of a phone.
        'max-md:[[data-action-bar]_&]:hidden',
        'pb-[max(0.55rem,env(safe-area-inset-bottom))]',
        hidden ? 'translate-y-[120%]' : 'translate-y-0',
      )}
    >
      <div className="relative mx-auto max-w-lg">
        <div className="flex items-end justify-between rounded-[1.75rem] border border-surface/10 bg-navy-950 px-1.5 pb-2 pt-2 shadow-[0_-8px_32px_color-mix(in_srgb,var(--navy-950)_35%,transparent)]">
          {left.map((item) => (
            <NavLink key={item.href} item={item} pathname={pathname} />
          ))}

          <Link
            href="/vendor/leads/"
            className={cn(
              'relative flex min-h-14 w-[5.25rem] shrink-0 flex-col items-center justify-end gap-1 px-1',
              'text-[10px] font-semibold tracking-wide text-orange-400',
            )}
            aria-current={pathname.startsWith('/vendor/leads') ? 'page' : undefined}
          >
            <span
              className={cn(
                'absolute -top-7 flex size-[3.85rem] items-center justify-center rounded-full',
                'bg-gradient-to-br from-orange-400 to-orange-500 text-navy-900',
                'shadow-[0_12px_28px_var(--glow-orange-strong)]',
                'ring-[6px] ring-navy-950/75',
              )}
            >
              <LeadsIcon />
              {leadBadge > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-card px-1 text-[10px] font-extrabold text-navy-950">
                  {leadBadge > 9 ? '9+' : leadBadge}
                </span>
              ) : null}
            </span>
            Leads
          </Link>

          {right.map((item) => (
            <NavLink key={item.href + item.label} item={item} pathname={pathname} />
          ))}
        </div>
      </div>
    </nav>
  );
}

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = item.match(pathname);
  return (
    <Link
      href={item.href}
      className={cn(
        'relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[10px] font-semibold tracking-wide transition',
        active ? 'text-orange-400' : 'text-surface/65 hover:text-surface',
      )}
      aria-current={active ? 'page' : undefined}
    >
      <span
        className={cn(
          'relative flex size-9 items-center justify-center rounded-xl transition',
          active && 'bg-orange-500/15',
        )}
      >
        {item.icon(active)}
        {item.badge && item.badge > 0 ? (
          <span className="absolute -right-1 -top-1 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-orange-500 px-1 text-[9px] font-extrabold text-navy-900">
            {item.badge > 9 ? '9+' : item.badge}
          </span>
        ) : null}
      </span>
      {item.label}
    </Link>
  );
}

function HomeIcon({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.2 : 0}
      />
    </svg>
  );
}

function BookingsIcon({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 3v2M17 3v2M4 9h16M6 6h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.2 : 0}
      />
    </svg>
  );
}

function ChatIcon({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H10l-4 3.5V6.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.2 : 0}
      />
    </svg>
  );
}

function MenuIcon({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 6h16M4 12h16M4 18h16"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.8}
        strokeLinecap="round"
      />
    </svg>
  );
}

function LeadsIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 6h16M4 12h10M4 18h14"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
