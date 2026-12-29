'use client';

import Link from 'next/link';
import { type ReactNode } from 'react';
import { cn } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { useMode } from '../../lib/auth/mode-provider';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { SupportFab } from '../support/support-fab';

export function VendorMenuView() {
  const { profile, user, signOut } = useAuth();
  const { draft } = useVendorStore();
  const { switchTo } = useMode();
  const { planName, fetchError, ready } = usePlanStore();
  const { chatRemaining, chatLimit, chatLabel, chatCovered, leadRemaining, leadLimit, leadLabel } =
    useVendorPlanAllowances();

  const name =
    draft.displayName.trim() ||
    draft.businessName.trim() ||
    user?.email ||
    'Your account';
  const phone = profile?.phoneE164 || '';

  const sections = [
    {
      title: 'Work',
      items: [
        { href: '/vendor/leads/', label: 'Leads' },
        { href: '/vendor/quotes/', label: 'Quotes' },
        { href: '/vendor/bookings/', label: 'Bookings' },
        { href: '/vendor/chat/', label: 'Chat' },
        { href: '/vendor/earnings/', label: 'Earnings' },
        { href: '/vendor/disputes/', label: 'Dispute/Support' },
        { href: '/vendor/availability/', label: 'Hours' },
        { href: '/vendor/services/', label: 'Services' },
        { href: '/vendor/rate-cards/', label: 'Rate cards' },
        { href: '/vendor/profile/', label: 'Profile, work photos and ratings' },
        { href: '/vendor/notifications/', label: 'Notifications' },
      ],
    },
    {
      title: 'Account',
      items: [
        { href: '/vendor/plan/', label: 'Plans and credits' },
        { href: '/vendor/invoices/', label: 'Invoices & receipts' },
        { href: '/app/help/', label: 'Help' },
        { href: '/vendor/account/', label: 'Settings' },
        { href: '/terms/', label: 'Legal' },
      ],
    },
  ];

  return (
    <div className="px-4 pb-6 pt-3">
      {/* Profile card */}
      <section className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card shadow-[0_12px_28px_color-mix(in_srgb,var(--navy-950)_7%,transparent)]">
        <div className="bg-gradient-to-r from-navy-950 to-navy-900 px-4 py-5 text-surface">
          <p className="text-xs font-semibold uppercase tracking-wide text-orange-400">Vendor</p>
          <p className="mt-1 truncate text-lg font-extrabold">{name}</p>
          {phone ? <p className="mt-0.5 text-sm text-surface/70">{phone}</p> : null}
        </div>
        <div className="flex gap-1 p-2">
          <button
            type="button"
            className="min-h-11 flex-1 rounded-xl text-sm font-bold text-muted-foreground transition hover:bg-card-muted"
            onClick={() => switchTo('buyer')}
          >
            Buyer mode
          </button>
        </div>
      </section>

      {/* Plan card */}
      <section className="mt-4 overflow-hidden rounded-[1.5rem] border border-orange-500/25 bg-orange-500/8">
        <Link
          href="/vendor/plan/"
          className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-orange-500/12"
        >
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-orange-400">Your plan</p>
            <p className="mt-0.5 truncate text-sm font-extrabold text-foreground">{planName}</p>
          </div>
          <Chevron />
        </Link>
        {fetchError ? (
          <p className="border-t border-border/40 px-4 pb-3 pt-2 text-xs text-warning">{fetchError}</p>
        ) : ready ? (
          <div className="grid grid-cols-2 divide-x divide-border/40 border-t border-border/40">
            <AllowancePill label="Chat messages" remaining={chatRemaining} limit={chatLimit} label2={chatLabel} covered={chatCovered} />
            <AllowancePill label="Lead alerts" remaining={leadRemaining} limit={leadLimit} label2={leadLabel} />
          </div>
        ) : (
          <div className="flex h-10 items-center justify-center border-t border-border/40">
            <div className="size-4 animate-spin rounded-full border-2 border-border border-t-orange-500" aria-label="Loading" />
          </div>
        )}
      </section>

      {/* Nav sections */}
      <div className="mt-5 space-y-5">
        {sections.map((section) => (
          <section key={section.title}>
            <h2 className="mb-2 px-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {section.title}
            </h2>
            <ul className="overflow-hidden rounded-[1.35rem] border border-border/60 bg-card">
              {section.items.map((item, index) => (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    className={cn(
                      'flex min-h-11 items-center justify-between gap-3 px-4 text-sm font-semibold text-foreground transition hover:bg-navy-950/5',
                      index > 0 && 'border-t border-border/60',
                    )}
                  >
                    <span>{item.label}</span>
                    <Chevron />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <button
        type="button"
        className="mt-5 flex min-h-11 w-full items-center justify-center rounded-[1.25rem] border border-border/70 bg-card text-sm font-bold text-danger transition hover:bg-danger/5"
        onClick={() => void signOut(false)}
      >
        Sign out
      </button>
      <SupportFab href="/vendor/disputes/?new=1" />
    </div>
  );
}

function AllowancePill({
  label,
  remaining,
  limit,
  label2,
  covered = false,
}: {
  label: string;
  remaining: number;
  limit: number;
  label2: string;
  covered?: boolean;
}) {
  const pct = !covered && limit > 0 ? Math.round(((limit - remaining) / limit) * 100) : 0;
  const isWarn = pct >= 80;
  return (
    <div className="px-4 py-2.5">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p
        className={cn('mt-0.5 text-sm font-bold tabular-nums', isWarn ? 'text-warning' : 'text-foreground')}
        aria-label={label2}
      >
        {remaining} <span className="font-normal text-muted-foreground">of {limit} left</span>
      </p>
    </div>
  );
}

function Chevron(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0 text-muted-foreground">
      <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
