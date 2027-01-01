'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../lib/auth/auth-provider';
import { useMode } from '../../lib/auth/mode-provider';
import { useMockStore } from '../../lib/app/mock-store';
import { useNotificationsStore } from '../../lib/app/notifications-store';
import { useRequestNews } from '../../lib/app/use-request-news';
import { useUnreadTotal } from '../../lib/app/use-unread-total';
import { useModeAvatar } from '../../lib/app/use-mode-avatar';
import { SupportFab } from '../support/support-fab';
import { useFeatureSwitches } from '../../lib/app/feature-switches';
import { WalletBalances } from './wallet-balances';
import { WhatsAppWindowChip } from './whatsapp-window';
// The server says which side of the club this person may open.
import { accessSchema, clubRead } from '../../lib/app/club';
import { useMyBlog } from './blog-parts';
import { Chevron, MenuGroups, MenuHero, MenuIcon, MenuShortcuts, MenuSignOut, ModeSwitch, type MenuSection } from './menu-parts';

/** The buyer menu. The vendor menu is its own page. */
export function MenuView() {
  const { profile, user, signOut } = useAuth();
  const { switchTo, vendorCta } = useMode();
  const switches = useFeatureSwitches();
  const { photoUrl } = useModeAvatar('buyer');
  const [importer, setImporter] = useState(false);
  const blog = useMyBlog();
  useEffect(() => {
    void clubRead(accessSchema, 'my_club_access').then((found) => found && setImporter(found.import));
  }, []);
  const { chats, account, usingMockFallback } = useMockStore();
  const { unreadCount } = useNotificationsStore();
  const demoUnread = useMemo(() => chats.reduce((sum, chat) => sum + (chat.unreadCount || 0), 0), [chats]);
  const liveUnread = useUnreadTotal('buyer', unreadCount);
  const unreadMessages = usingMockFallback ? demoUnread : liveUnread;
  const requestNews = useRequestNews(unreadCount);

  const sections: MenuSection[] = [
    {
      title: 'Your activity',
      items: [
        { href: '/app/bookings/', label: 'Bookings', icon: 'bookings', note: 'Jobs and visits you have agreed' },
        { href: '/app/invoices/', label: 'Invoices and receipts', icon: 'receipt', note: 'What you paid and when' },
        { href: '/app/saved/', label: 'Saved vendors', icon: 'heart', note: 'People you want to use again' },
        { href: '/app/disputes/', label: 'Dispute/Support', icon: 'support', note: 'Report a problem with a job' },
        ...(importer ? [{ href: '/app/club/', label: 'Ivy Club', icon: 'club' as const, note: 'Shipments you can join' }] : []),
        ...(switches?.recruiter_rewards_enabled ? [{ href: '/app/recruiter/', label: 'Bring vendors', icon: 'plug' as const, note: 'Earn a reward for each one' }] : []),
        ...(switches?.plug_enabled ? [{ href: '/app/plug/', label: 'Plug Track', icon: 'plug' as const, note: 'Invite people and earn' }] : []),
        ...(blog?.on ? [{ href: '/app/blog/', label: 'Blog and updates', icon: 'news' as const, note: 'News, tips and vendor stories', dot: blog.unread }] : []),
      ],
    },
    {
      title: 'Your account',
      items: [
        { href: '/app/plan/', label: 'Plans and credits', icon: 'plan', note: 'Your plan and what is left' },
        ...(switches?.usage_history ? [{ href: '/app/usage/', label: 'Usage', icon: 'usage' as const, note: 'What your credit was spent on' }] : []),
        { href: '/app/account/?tab=settings', label: 'Settings', icon: 'settings', note: 'Appearance, security and your account' },
        { href: '/app/help/', label: 'Help and support', icon: 'help', note: 'Answers and our team' },
        { href: '/terms/', label: 'Legal', icon: 'legal', note: 'Terms and privacy' },
      ],
    },
  ];

  return (
    <div className="space-y-6 pb-20">
      <MenuHero eyebrow="Buyer" name={profile?.displayName || user?.email || 'Your account'} phone={profile?.phoneE164 || account.phone || 'Add your phone number'} photoUrl={photoUrl} profileHref="/app/account/">
        {vendorCta.kind === 'enter' ? <ModeSwitch mode="buyer" onSwitch={switchTo} /> : null}
      </MenuHero>

      <MenuShortcuts items={[
        { href: '/app/requests/', label: 'Requests', icon: 'requests', badge: requestNews.length },
        { href: '/app/chats/', label: 'Chats', icon: 'chat', badge: unreadMessages },
        { href: '/app/notifications/', label: 'Alerts', icon: 'bell', badge: unreadCount },
        { href: '/app/services/', label: 'Services', icon: 'tools' },
      ]} />

      <WhatsAppWindowChip side="buyer" />

      {switches?.credit_packs || switches?.usage_history ? <WalletBalances vendor={vendorCta.kind === 'enter'} /> : null}

      {vendorCta.kind === 'enter' ? null : (
        <Link href={vendorCta.href} className="relative flex min-h-20 items-center gap-4 overflow-hidden rounded-3xl border border-orange-500/40 bg-orange-500/10 p-4 transition hover:bg-orange-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500 text-navy-900"><MenuIcon name="store" size={24} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-extrabold text-foreground">{vendorCta.label}</span>
            <span className="block text-sm text-muted-foreground">{vendorCta.kind === 'pending' ? 'See where your application is.' : 'Offer a service? Get matched buyers. Free to join.'}</span>
          </span>
          <Chevron />
        </Link>
      )}

      <MenuGroups sections={sections} />
      <MenuSignOut onClick={() => void signOut(false)} />
      <SupportFab href="/app/disputes/?new=1" />
    </div>
  );
}
