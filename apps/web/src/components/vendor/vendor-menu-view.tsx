'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { cn } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { useMode } from '../../lib/auth/mode-provider';
import { accessSchema, clubRead } from '../../lib/app/club';
import { useFeatureSwitches } from '../../lib/app/feature-switches';
import { usePlanStore } from '../../lib/app/plan-store';
import { useModeAvatar } from '../../lib/app/use-mode-avatar';
import { useUnreadTotal } from '../../lib/app/use-unread-total';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';
import { useMyBlog } from '../app/blog-parts';
import { Chevron, MenuGroups, MenuHero, MenuShortcuts, MenuSignOut, ModeSwitch, type MenuSection } from '../app/menu-parts';
import { WalletBalances } from '../app/wallet-balances';
import { WhatsAppWindowChip } from '../app/whatsapp-window';
import { SupportFab } from '../support/support-fab';

export function VendorMenuView() {
  const { profile, user, signOut } = useAuth();
  const { draft, openLeads } = useVendorStore();
  const { switchTo } = useMode();
  const switches = useFeatureSwitches();
  const { photoUrl } = useModeAvatar('vendor');
  const unreadChats = useUnreadTotal('vendor');
  const { planName, fetchError, ready } = usePlanStore();
  const { chatRemaining, chatLimit, chatLabel, chatCovered, leadRemaining, leadLimit, leadLabel } = useVendorPlanAllowances();
  const [exporter, setExporter] = useState(false);
  const blog = useMyBlog();
  useEffect(() => {
    void clubRead(accessSchema, 'my_club_access').then((found) => found && setExporter(found.export));
  }, []);

  const sections: MenuSection[] = [
    {
      title: 'Your work',
      items: [
        { href: '/vendor/quotes/', label: 'Quotes', icon: 'quote', note: 'Prices you have sent' },
        { href: '/vendor/bookings/', label: 'Bookings', icon: 'bookings', note: 'Jobs and visits to do' },
        { href: '/vendor/availability/', label: 'Hours', icon: 'clock', note: 'When buyers can book you' },
        { href: '/vendor/services/', label: 'Services', icon: 'tools', note: 'What you offer, and your prices' },
        ...(switches?.vendor_rate_cards_page ? [{ href: '/vendor/rate-cards/', label: 'Rate cards', icon: 'tag' as const, note: 'Your usual prices' }] : []),
        { href: '/vendor/disputes/', label: 'Dispute/Support', icon: 'support', note: 'Report a problem with a job' },
        ...(exporter ? [{ href: '/vendor/club/', label: 'Ivy Club', icon: 'club' as const, note: 'Export, coming soon' }] : []),
        ...(switches?.plug_enabled ? [{ href: '/vendor/plug/', label: 'Plug Track', icon: 'plug' as const, note: 'Invite people and earn' }] : []),
        ...(blog?.on ? [{ href: '/vendor/blog/', label: 'Blog and updates', icon: 'news' as const, note: 'News, tips and vendor stories', dot: blog.unread }] : []),
      ],
    },
    {
      title: 'Your business',
      items: [
        { href: '/vendor/profile/', label: 'Profile, work photos and ratings', icon: 'person', note: 'What buyers see' },
        { href: '/vendor/plan/', label: 'Plans and credits', icon: 'plan', note: 'Your plan and what is left' },
        ...(switches?.usage_history ? [{ href: '/vendor/usage/', label: 'Usage', icon: 'usage' as const, note: 'What your credit was spent on' }] : []),
        { href: '/vendor/invoices/', label: 'Invoices and receipts', icon: 'receipt', note: 'What you paid and when' },
        { href: '/vendor/notifications/', label: 'Notifications', icon: 'bell', note: 'Leads, bookings and payments' },
        { href: '/vendor/account/', label: 'Settings', icon: 'settings', note: 'Name, photo, alerts and sign-in' },
        { href: '/app/help/', label: 'Help', icon: 'help', note: 'Answers and our team' },
        { href: '/terms/', label: 'Legal', icon: 'legal', note: 'Terms and privacy' },
      ],
    },
  ];

  return (
    <div className="-mt-6 space-y-6 pb-20 md:mt-0">
      <MenuHero eyebrow="Vendor" name={draft.displayName.trim() || draft.businessName.trim() || user?.email || 'Your account'} phone={profile?.phoneE164 || ''} photoUrl={photoUrl} profileHref="/vendor/profile/">
        <ModeSwitch mode="vendor" onSwitch={switchTo} />
      </MenuHero>

      <MenuShortcuts items={[
        { href: '/vendor/leads/', label: 'Leads', icon: 'leads', badge: openLeads },
        { href: '/vendor/chat/', label: 'Chats', icon: 'chat', badge: unreadChats },
        { href: '/vendor/bookings/', label: 'Bookings', icon: 'bookings' },
        { href: '/vendor/earnings/', label: 'Earnings', icon: 'money' },
      ]} />

      <WhatsAppWindowChip side="vendor" />

      <section aria-label="Your plan" className="overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
        <Link href="/vendor/plan/" className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition hover:bg-orange-500/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500">
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-muted-foreground">Your plan</span>
            <span className="block truncate text-base font-extrabold text-foreground">{planName}</span>
          </span>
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
          <div role="status" aria-label="Loading your plan" className="h-14 border-t border-border/40 bg-card-muted motion-safe:animate-pulse" />
        )}
      </section>

      {switches?.credit_packs || switches?.usage_history ? <WalletBalances vendor /> : null}

      <MenuGroups sections={sections} />
      <MenuSignOut onClick={() => void signOut(false)} />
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
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn('mt-0.5 text-sm font-bold tabular-nums', isWarn ? 'text-warning' : 'text-foreground')}
        aria-label={label2}
      >
        {remaining} <span className="font-normal text-muted-foreground">of {limit} left</span>
      </p>
    </div>
  );
}
