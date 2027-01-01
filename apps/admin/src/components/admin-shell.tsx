'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Logo, cn } from '@askalert/ui';
import { useAdminAuth } from '../lib/admin-auth';
import { useAdminStore } from '../lib/admin-store';
import { mayOpenPage, roleLabels } from '../lib/roles';
import { FindById } from './find-by-id';
import { AdminNotificationProvider, NotificationBell, useAdminNotifications } from './admin-notifications';
import { FRESH_PAGES, menuCount, menuCountWords } from '../lib/menu-counts';
import { MenuCountsProvider, useMenuCounts } from './menu-counts';
import { RetiredSecretsNotice } from './retired-secrets-notice';
import { SecurityBell, SecurityProvider, useSecurity } from './security-bell';
import { StaffAvatar, StaffFacesProvider, useStaffFaces } from './staff-avatar';

type NavItem = {
  href: string;
  label: string;
  icon: ReactNode;
  badge?: number;
  badgeWords?: string;
};

const marketplace: NavItem[] = [
  { href: '/', label: 'Dashboard', icon: <DashIcon /> },
  { href: '/catalog', label: 'Catalog', icon: <CatalogIcon /> },
  { href: '/catalog-health', label: 'Catalog health', icon: <CatalogIcon /> },
  { href: '/areas', label: 'Geography', icon: <MapIcon /> },
  { href: '/vendors', label: 'Vendors', icon: <UsersIcon /> },
  { href: '/public-pages', label: 'Public pages', icon: <PagesIcon /> },
  { href: '/seo', label: 'SEO', icon: <PagesIcon /> },
];

const whatsapp: NavItem[] = [
  { href: '/whatsapp', label: 'Live WhatsApp', icon: <ChatIcon /> },
  { href: '/templates', label: 'WA templates', icon: <ChatIcon /> },
  { href: '/rollout', label: 'WA rollout', icon: <ChatIcon /> },
  { href: '/simulator', label: 'Capture sim', icon: <ChatIcon /> },
];

const operations: { title: string; items: NavItem[] }[] = [
  { title: 'Daily work', items: [
    { href: '/requests', label: 'Requests', icon: <BellIcon /> },
    { href: '/bookings', label: 'Bookings', icon: <AlertIcon /> },
    { href: '/disputes', label: 'Dispute/Support', icon: <AlertIcon /> },
    { href: '/inspections', label: 'Inspections', icon: <AlertIcon /> },
    { href: '/users', label: 'Users', icon: <PersonIcon /> },
    { href: '/appeals', label: 'Appeals', icon: <PersonIcon /> },
    { href: '/avatars', label: 'Profile photos', icon: <PersonIcon /> },
  ] },
  { title: 'Safety checks', items: [
    { href: '/security', label: 'Security', icon: <ShieldIcon /> },
    { href: '/trust', label: 'Trust center', icon: <AlertIcon /> },
    { href: '/messages-review', label: 'Messages under review', icon: <AlertIcon /> },
    { href: '/media-checks', label: 'Media being checked', icon: <AlertIcon /> },
    { href: '/visit-photos', label: 'Visit photos', icon: <PersonIcon /> },
    { href: '/chat-viewer', label: 'Chat viewer', icon: <ChatIcon /> },
    { href: '/moderation-review', label: 'Moderation review', icon: <AlertIcon /> },
    { href: '/ratings', label: 'Ratings', icon: <PersonIcon /> },
  ] },
  { title: 'Money', items: [
    { href: '/payments', label: 'Payments', icon: <CashIcon /> },
    { href: '/payouts', label: 'Payouts', icon: <CashIcon /> },
    { href: '/staged-payout', label: 'Paying in parts', icon: <CashIcon /> },
    { href: '/pricing', label: 'Pricing and plans', icon: <PlansIcon /> },
    { href: '/usage-costs', label: 'Usage costs and limits', icon: <PlansIcon /> },
  ] },
  { title: 'Reports', items: [
    { href: '/funnel', label: 'Funnel', icon: <CostIcon /> },
    { href: '/reports/vat', label: 'VAT Report', icon: <CostIcon /> },
    { href: '/reports/fees', label: 'Fees Report', icon: <CostIcon /> },
    { href: '/reports/request-cost', label: 'Cost per request', icon: <CostIcon /> },
    { href: '/reports/wallets', label: 'Wallet check', icon: <CashIcon /> },
    { href: '/usage', label: 'Usage', icon: <UsageIcon /> },
    { href: '/cost', label: 'Cost', icon: <CostIcon /> },
  ] },
  { title: 'Growth', items: [
    { href: '/supply', label: 'Finding vendors', icon: <UsersIcon /> },
    { href: '/club', label: 'Ivy Club', icon: <UsersIcon /> },
    { href: '/plug', label: 'Plug Track', icon: <UsersIcon /> },
    { href: '/prize-draw', label: 'Prize Draw', icon: <UsersIcon /> },
    { href: '/posts', label: 'Posts', icon: <PagesIcon /> },
    { href: '/announcements', label: 'Announcements', icon: <BellIcon /> },
    { href: '/mail', label: 'Mail', icon: <ChatIcon /> },
    { href: '/subscribers', label: 'Subscribers', icon: <UsersIcon /> },
    { href: '/channel-post', label: 'Channel post helper', icon: <ChatIcon /> },
  ] },
  { title: 'System', items: [
    { href: '/health', label: 'Health', icon: <AlertIcon /> },
    { href: '/agent', label: 'Agent', icon: <ChatIcon /> },
    { href: '/agent-modes', label: 'Agent modes', icon: <GearIcon /> },
    { href: '/provider-settings', label: 'Providers', icon: <GearIcon /> },
    { href: '/service-switches', label: 'Service switches', icon: <GearIcon /> },
    { href: '/audit', label: 'Audit log', icon: <AuditIcon /> },
    { href: '/staff', label: 'Staff', icon: <UsersIcon /> },
    { href: '/settings', label: 'Settings', icon: <GearIcon /> },
  ] },
];

function isActive(pathname: string, href: string) {
  return href === '/'
    ? pathname === '/'
    : pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminShell({ children }: { children: ReactNode }) {
  return (
    <AdminNotificationProvider>
      <MenuCountsProvider>
        <StaffFacesProvider>
          <SecurityProvider>
            <AdminShellFrame>{children}</AdminShellFrame>
          </SecurityProvider>
        </StaffFacesProvider>
      </MenuCountsProvider>
    </AdminNotificationProvider>
  );
}

function AdminShellFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { attention, groups } = useAdminNotifications();
  const { role } = useAdminStore();
  const writer = role === 'content_writer';
  const { user, signOut, supabaseConfigured } = useAdminAuth();
  const emailLabel = user?.email?.split('@')[0] ?? 'Admin';
  const face = useStaffFaces().find(user?.id);
  const { bell } = useSecurity();
  const myName = face?.name || emailLabel;
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const { counts, opened } = useMenuCounts();
  const profileRef = useRef<HTMLDivElement | null>(null);

  const whatsappNav = whatsapp.map((item) =>
    item.href === '/whatsapp' ? { ...item, badge: attention, badgeWords: `${attention} waiting` } : item,
  );
  const allowed = (item: NavItem) => mayOpenPage(role, item.href) && (item.href !== '/security' || bell.allowed);
  const counted = (item: NavItem): NavItem => item.href === '/security' && bell.allowed ? { ...item, badge: bell.unread, badgeWords: `${bell.unread} new` } : ({ ...item, badge: menuCount(counts, item.href), badgeWords: menuCountWords(counts, item.href) });
  const operationsNav = operations
    .map((group) => ({ ...group, items: group.items.filter((item) => allowed(item) && (item.href !== '/staff' || role === 'super_admin')).map(counted) }))
    .filter((group) => group.items.length > 0);

  // Opening a page that lists new things clears its number for this person.
  useEffect(() => {
    const page = FRESH_PAGES.find((href) => pathname === href || pathname === `${href}/`);
    if (page) opened(page);
  }, [pathname, opened]);

  useEffect(() => {
    setMenuOpen(false);
    setProfileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!profileOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (!profileRef.current?.contains(target)) setProfileOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileOpen(false);
    };
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointer);
      window.addEventListener('keydown', onKey);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [profileOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [menuOpen]);

  async function handleSignOut(everywhere: boolean) {
    setProfileOpen(false);
    await signOut(everywhere);
    window.location.href = '/sign-in/';
  }

  return (
    <div className={cn('min-h-screen bg-[radial-gradient(90%_60%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_10%,transparent),_transparent_50%),radial-gradient(70%_50%_at_100%_0%,_color-mix(in_srgb,var(--navy-700)_12%,transparent),_transparent_45%),var(--surface-subtle)] lg:grid lg:grid-cols-[16.5rem_1fr]', pathname.startsWith('/whatsapp') && 'lg:h-screen lg:overflow-hidden')}>
      <aside className="relative hidden border-r border-navy-700/60 bg-navy-950 text-surface lg:sticky lg:top-0 lg:flex lg:h-screen lg:min-h-0 lg:flex-col lg:overflow-y-auto aa-scroll">
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_40%_at_0%_0%,_var(--glow-orange-strong),_transparent_55%)]"
          aria-hidden
        />
        <div className="relative flex shrink-0 items-center gap-3 px-4 py-5">
          <Logo variant="reversed" className="h-7 w-auto" />
          <span className="rounded-full border border-surface/15 bg-surface/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-orange-400">
            Ops
          </span>
        </div>
        <nav aria-label="Admin" className="relative space-y-4 px-3 pb-4">
          <NavGroup title="Marketplace" items={marketplace.filter(allowed).map(counted)} pathname={pathname} />
          <NavGroup title="WhatsApp" items={whatsappNav.filter(allowed)} pathname={pathname} />
          {operationsNav.map((group) => <NavGroup key={group.title} title={group.title} items={group.items} pathname={pathname} />)}
        </nav>
      </aside>

      {menuOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-navy-950/55"
            onClick={() => setMenuOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Admin menu"
            className="absolute inset-y-0 left-0 flex w-[min(20rem,88vw)] flex-col bg-navy-950 text-surface shadow-2xl"
          >
            <div
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_40%_at_0%_0%,_var(--glow-orange-strong),_transparent_55%)]"
              aria-hidden
            />
            <div className="relative flex items-center justify-between gap-3 border-b border-surface/10 px-4 py-4">
              <div className="flex items-center gap-3">
                <Logo variant="reversed" className="h-7 w-auto" />
                <span className="rounded-full border border-surface/15 bg-surface/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-orange-400">
                  Ops
                </span>
              </div>
              <button
                type="button"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-surface/80 hover:bg-surface/10"
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>
            {writer ? null : <div className="relative px-3 pt-4 md:hidden"><FindById onFound={() => setMenuOpen(false)} /></div>}
            <nav aria-label="Admin mobile" className="relative flex-1 overflow-y-auto px-3 py-4 aa-scroll">
              <NavGroup title="Marketplace" items={marketplace.filter(allowed).map(counted)} pathname={pathname} stacked />
              <hr className="my-4 border-surface/10" />
              <NavGroup title="WhatsApp" items={whatsappNav.filter(allowed)} pathname={pathname} stacked />
              {operationsNav.map((group) => (
                <div key={group.title}>
                  <hr className="my-4 border-surface/10" />
                  <NavGroup title={group.title} items={group.items} pathname={pathname} stacked />
                </div>
              ))}
            </nav>
          </div>
        </div>
      ) : null}

      <div className={cn('flex min-w-0 flex-col', pathname.startsWith('/whatsapp') && 'lg:h-full lg:min-h-0 lg:overflow-hidden')}>
        <header className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-3 border-b border-navy-700/50 bg-navy-950 px-3 pt-[max(0.6rem,env(safe-area-inset-top))] pb-2.5 text-surface lg:sticky lg:border-border/80 lg:bg-card/90 lg:px-6 lg:pt-3 lg:pb-3 lg:text-foreground lg:backdrop-blur-xl">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-surface/20 bg-surface/10 text-surface lg:hidden"
              aria-label="Open menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <MenuIcon />
            </button>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold uppercase tracking-[0.14em] text-orange-400 lg:text-orange-text">
                <span className="sm:hidden">AskAlert</span>
                <span className="hidden sm:inline">AskAlert Admin</span>
              </p>
              <p className="hidden text-sm text-muted-foreground sm:block">Lagos operations console</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {writer ? null : <><div className="hidden md:block"><FindById /></div><NotificationBell tone="header" /></>}
            <SecurityBell />
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-surface/20 bg-surface/10 px-1.5 py-1.5 pr-2.5 shadow-sm lg:border-border lg:bg-surface"
                aria-label="Account menu"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((value) => !value)}
              >
                <StaffAvatar name={myName} seed={user?.id} photo={face?.photo} />
                <span className="hidden min-w-0 text-left sm:block">
                  <span className="block max-w-40 truncate text-xs font-bold text-surface lg:text-foreground">
                    {myName}
                  </span>
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-orange-400 lg:text-orange-text">
                    {roleLabels[role]}
                  </span>
                </span>
                <ChevronIcon open={profileOpen} className="text-surface/70 lg:text-muted-foreground" />
              </button>

              {profileOpen ? (
                <div className="absolute right-0 z-50 mt-2 w-[min(18rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-border bg-card shadow-lg">
                  <div className="flex items-center gap-3 border-b border-border px-4 py-3">
                    <StaffAvatar name={myName} seed={user?.id} photo={face?.photo} size="lg" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-foreground">{myName}</p>
                      <p className="truncate text-xs text-muted-foreground">{user?.email ?? 'Local admin'}</p>
                      <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-text">{face?.title || roleLabels[role]}</p>
                    </div>
                  </div>
                  <div className="p-1.5">
                    <Link href="/profile/" className="flex min-h-11 items-center gap-2.5 rounded-xl px-3 text-sm font-semibold text-foreground hover:bg-surface-subtle" onClick={() => setProfileOpen(false)}>
                      <PersonIcon />
                      My profile
                    </Link>
                    <Link href="/profile/?tab=alerts" className="flex min-h-11 items-center gap-2.5 rounded-xl px-3 text-sm font-semibold text-foreground hover:bg-surface-subtle" onClick={() => setProfileOpen(false)}>
                      <GearIcon />
                      Settings
                    </Link>
                    {writer ? null : <Link
                      href="/notifications"
                      className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 text-sm font-semibold text-foreground hover:bg-surface-subtle"
                      onClick={() => setProfileOpen(false)}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <BellIcon />
                        Notifications
                      </span>
                      {groups.length > 0 ? (
                        <span className="inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1.5 text-[10px] font-extrabold text-navy-900">
                          {groups.length > 99 ? '99+' : groups.length}
                        </span>
                      ) : null}
                    </Link>}
                  </div>
                  {supabaseConfigured ? (
                    <div className="border-t border-border p-1.5">
                      <button
                        type="button"
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-semibold text-foreground hover:bg-surface-subtle"
                        onClick={() => {
                          void handleSignOut(false);
                        }}
                      >
                        <SignOutIcon />
                        Sign out
                      </button>
                      <button
                        type="button"
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-semibold text-danger hover:bg-surface-subtle"
                        onClick={() => {
                          void handleSignOut(true);
                        }}
                      >
                        <SignOutEverywhereIcon />
                        Sign out everywhere
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main
          className={cn(
            'min-h-0 flex-1 p-4 sm:p-6 lg:p-8',
            pathname.startsWith('/whatsapp')
              ? 'flex flex-col overflow-hidden'
              : '',
          )}
        >
          <div
            className={cn(
              'admin-page min-h-0 w-full',
              pathname.startsWith('/whatsapp') &&
                'flex min-h-0 flex-1 flex-col overflow-hidden',
            )}
          >
            {writer ? null : <RetiredSecretsNotice />}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

function NavGroup({
  title,
  items,
  pathname,
  stacked = false,
}: {
  title: string;
  items: NavItem[];
  pathname: string;
  stacked?: boolean;
}) {
  return (
    <div>
      <p
        className={cn(
          'mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-surface/40',
          stacked ? 'block' : 'hidden lg:block',
        )}
      >
        {title}
      </p>
      <div className={cn(stacked ? 'flex flex-col gap-1' : 'flex flex-col gap-1')}>
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'inline-flex min-h-11 items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-semibold transition',
                active
                  ? 'bg-orange-500 text-navy-900 shadow-[0_8px_20px_var(--glow-orange)]'
                  : 'text-surface/70 hover:bg-surface/10 hover:text-surface',
              )}
            >
              <span className={cn('opacity-90', active ? 'text-navy-900' : 'text-orange-400')}>
                {item.icon}
              </span>
              {item.label}
              {item.badge && item.badge > 0 ? (
                <span
                  className={cn(
                    'ml-auto inline-flex min-h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold',
                    active ? 'bg-navy-950 text-orange-400' : 'bg-orange-500 text-navy-900',
                  )}
                >
                  <span aria-hidden>{item.badge > 99 ? '99+' : item.badge}</span>
                  <span className="sr-only">{item.badgeWords}</span>
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function MenuIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ChevronIcon({ open, className }: { open: boolean; className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={cn('text-muted-foreground transition', open && 'rotate-180', className)}
    >
      <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SignOutIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M15 8l4 4-4 4M10 12h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SignOutEverywhereIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M15 8l4 4-4 4M10 12h9M19 5l1.5 1.5M19 19l1.5-1.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 4h7v7H4V4Zm9 0h7v5h-7V4ZM4 13h7v7H4v-7Zm9 3h7v4h-7v-4Z" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function MapIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 4v14M15 6v14" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="9" cy="8" r="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M3.5 19c1.2-3 3.2-4.5 5.5-4.5S13.3 16 14.5 19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="17" cy="9" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M16 14.5c1.6.3 2.9 1.4 3.8 3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M6 9a6 6 0 1 1 12 0c0 3.5 1.5 5 2 6H4c.5-1 2-2.5 2-6Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M10 19a2 2 0 0 0 4 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 3 5 6v5c0 4.6 3 8 7 10 4-2 7-5.4 7-10V6l-7-3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 3 3 20h18L12 3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M12 10v4M12 17h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="3" y="6" width="18" height="12" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M12 3.5v2.2M12 18.3V20.5M4.9 6.5l1.6 1.6M17.5 15.9l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.9 17.5l1.6-1.6M17.5 8.1l1.6-1.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PlansIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M5 5h14v4H5V5Zm0 5h14v4H5v-4Zm0 5h14v4H5v-4Z" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function UsageIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 19V5M4 19h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M8 15v-4M12 15V8M16 15v-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CostIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 7v10M9.5 9.5c.6-1 1.5-1.5 2.5-1.5 1.4 0 2.5.8 2.5 2s-1.1 2-2.5 2h-1c-1.4 0-2.5.8-2.5 2s1.1 2 2.5 2c1 0 1.9-.5 2.5-1.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PersonIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5 19c1.6-3 3.8-4.5 7-4.5s5.4 1.5 7 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function AuditIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M7 4h10a2 2 0 0 1 2 2v14l-3.5-2L12 20l-3.5-2L5 20V6a2 2 0 0 1 2-2Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 9h6M9 13h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PagesIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 3h7l4 4v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M14 3v4h4M9 12h6M9 16h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CatalogIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v14.5a1.5 1.5 0 0 1-1.5 1.5H6.5A2.5 2.5 0 0 1 4 17.5v-11Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M8 8h8M8 12h8M8 16h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H11l-4 3v-3H7.5A2.5 2.5 0 0 1 5 13.5v-7Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M8.5 9h7M8.5 12h4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
