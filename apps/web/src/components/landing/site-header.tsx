'use client';

/**
 * The public header. On the homepage it sits see-through over the hero and turns solid navy after a small scroll; on every other
 * page it is solid from the start. Section links are /#section everywhere, so they also work from another page. On a phone the
 * menu opens over the whole screen, keeps focus inside, and closes on Esc, on a link, or on the close button.
 */
import Link from '../site/site-link';
import { useEffect, useRef, useState } from 'react';
import { Logo, cn } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { CloseIcon, MenuIcon } from '../site/icons';
import { AccountMenu } from './account-menu';
import { extraLinks, useSiteExtras } from '../../lib/site-extras';

export const NAV_LINKS = [
  { href: '/how-it-works/', label: 'How it works' },
  { href: '/#categories', label: 'Categories' },
  { href: '/#plans', label: 'Plans' },
  { href: '/#vendors', label: 'For vendors' },
  { href: '/#about', label: 'About' },
  { href: '/#faq', label: 'FAQ' },
] as const;

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 focus-visible:ring-offset-navy-950';

export function SiteHeader({ overHero = false }: { overHero?: boolean }) {
  const [solid, setSolid] = useState(!overHero);
  const [open, setOpen] = useState(false);
  const { ready, user } = useAuth();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  // Import, Export and Blog join the menu only while a super admin has their pages on. With them, the desktop bar leaves out
  // About to keep one line; the phone menu keeps every link.
  const extras = extraLinks(useSiteExtras());
  const phoneLinks = [...NAV_LINKS.slice(0, 4), ...extras, ...NAV_LINKS.slice(4)];
  const barLinks = extras.length ? phoneLinks.filter((l) => l.label !== 'About') : phoneLinks;

  useEffect(() => {
    if (!overHero) return undefined;
    const sync = () => setSolid(window.scrollY > 24);
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, [overHero]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>('a, button')];
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
      opener.current?.focus();
    };
  }, [open]);

  const signedIn = ready && Boolean(user);

  return (
    <>
    <header
      data-solid={solid || open ? 'true' : 'false'}
      className={cn(
        'top-0 z-50 w-full transition-[background-color,box-shadow,border-color] duration-300',
        overHero ? 'fixed' : 'sticky',
        solid || open ? 'border-b border-surface/10 bg-navy-950/95 shadow-[0_10px_30px_-18px_rgba(0,0,0,0.7)] backdrop-blur-md' : 'border-b border-transparent bg-transparent',
      )}
    >
      <a href="#main" className={cn('sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-orange-500 focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-navy-900', FOCUS)}>
        Skip to the page
      </a>
      <div className="mx-auto flex h-[4.5rem] w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" aria-label="AskAlert home" className={cn('inline-flex min-h-11 shrink-0 items-center rounded-full', FOCUS)}>
          <Logo variant="reversed" className="h-8 w-auto" width={120} height={32} fetchPriority="high" />
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
          {barLinks.map((link) => (
            <a key={link.href} href={link.href} className={cn('inline-flex min-h-11 items-center rounded-full px-3.5 text-[0.95rem] font-semibold text-surface/80 transition hover:bg-surface/10 hover:text-surface', FOCUS)}>
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          {signedIn ? (
            <AccountMenu />
          ) : (
            <>
              <Link href="/auth/sign-in/" className={cn('hidden min-h-11 items-center rounded-full px-4 text-[0.95rem] font-semibold text-surface/85 transition hover:bg-surface/10 hover:text-surface sm:inline-flex', FOCUS)}>
                Sign in
              </Link>
              <Link href="/auth/sign-up/" className={cn('hidden min-h-11 items-center rounded-full border border-surface/35 px-5 text-[0.95rem] font-bold text-surface transition hover:border-orange-400 hover:bg-orange-500 hover:text-navy-900 sm:inline-flex', FOCUS)}>
                Get started
              </Link>
            </>
          )}
          <button
            ref={opener}
            type="button"
            className={cn('inline-flex size-11 items-center justify-center rounded-full border border-surface/20 text-surface transition hover:bg-surface/10 lg:hidden', FOCUS)}
            aria-expanded={open}
            aria-controls="site-menu"
            onClick={() => setOpen(true)}
          >
            <span className="sr-only">Open menu</span>
            <MenuIcon size={22} />
          </button>
        </div>
      </div>

    </header>
      {/* Outside the header: its blur would make the header the box that `fixed` fills, and squash the menu into that strip. */}
      {open ? (
        <div id="site-menu" ref={panel} role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-[70] flex flex-col overflow-y-auto bg-navy-950 text-surface lg:hidden">
          <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-orange-500/15 blur-3xl" />
          <div className="relative flex h-[4.5rem] items-center justify-between px-4 sm:px-6">
            <Link href="/" aria-label="AskAlert home" onClick={() => setOpen(false)} className={cn('inline-flex min-h-11 items-center rounded-full', FOCUS)}>
              <Logo variant="reversed" className="h-8 w-auto" width={120} height={32} />
            </Link>
            <button type="button" onClick={() => setOpen(false)} className={cn('inline-flex size-11 items-center justify-center rounded-full border border-surface/20 hover:bg-surface/10', FOCUS)}>
              <span className="sr-only">Close menu</span>
              <CloseIcon size={22} />
            </button>
          </div>
          <nav aria-label="Main" className="relative flex flex-1 flex-col px-4 pb-8 pt-4 sm:px-6">
            {phoneLinks.map((link) => (
              <a key={link.href} href={link.href} onClick={() => setOpen(false)} className={cn('flex min-h-14 items-center border-b border-surface/10 text-2xl font-extrabold tracking-tight', FOCUS)}>
                {link.label}
              </a>
            ))}
            <div className="mt-auto grid gap-3 pt-8">
              {signedIn ? (
                <Link href="/app/" onClick={() => setOpen(false)} className={cn('flex min-h-14 items-center justify-center rounded-full bg-gradient-to-r from-orange-500 to-orange-400 text-base font-extrabold text-navy-900', FOCUS)}>Open AskAlert</Link>
              ) : (
                <>
                  <Link href="/auth/sign-up/" onClick={() => setOpen(false)} className={cn('flex min-h-14 items-center justify-center rounded-full bg-gradient-to-r from-orange-500 to-orange-400 text-base font-extrabold text-navy-900', FOCUS)}>Get started</Link>
                  <Link href="/auth/sign-in/" onClick={() => setOpen(false)} className={cn('flex min-h-14 items-center justify-center rounded-full border border-surface/30 text-base font-bold', FOCUS)}>Sign in</Link>
                </>
              )}
            </div>
          </nav>
        </div>
      ) : null}
    </>
  );
}
