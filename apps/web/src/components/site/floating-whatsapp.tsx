'use client';

/**
 * The floating WhatsApp button (switch floating_whatsapp_enabled, off by default; the words, message, side, delay and pages come
 * from Admin, Settings, Website). After the delay it appears and opens to show its words for a few seconds, then folds to a circle.
 * 56 px, clear of the phone's home bar, and out of the way while the install sheet is open. Never on sign-in, checkout or the
 * legal pages.
 */
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { cn } from '@askalert/ui';
import { INSTALL_SHEET_EVENT } from '../../lib/install';
import { whatsappDigits, whatsappLink, type Website } from '../../lib/website';
import { WhatsAppIcon } from './icons';

const NEVER = ['/auth', '/checkout', '/terms', '/privacy', '/newsletter', '/unsubscribe'];

export function hiddenOn(path: string, hide: readonly string[]): boolean {
  const clean = path.replace(/\/+$/, '') || '/';
  const under = (base: string) => (base === '/' ? clean === '/' : clean === base || clean.startsWith(`${base}/`));
  return NEVER.some(under) || hide.some((h) => under(h.replace(/\/+$/, '') || '/'));
}

export function FloatingWhatsApp({ site }: { site: Website | null | undefined }) {
  const path = usePathname() ?? '/';
  const fab = site?.fab ?? null;
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    const onSheet = (e: Event) => setSheet(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener(INSTALL_SHEET_EVENT, onSheet);
    return () => window.removeEventListener(INSTALL_SHEET_EVENT, onSheet);
  }, []);

  useEffect(() => {
    if (!fab) return undefined;
    const show = window.setTimeout(() => {
      setShown(true);
      // On a phone near the top of the page the wide label would cover the hero's sign-in link: the round icon only.
      setOpen(window.innerWidth >= 768 || window.scrollY > window.innerHeight * 0.6);
    }, fab.delay * 1000);
    const fold = window.setTimeout(() => setOpen(false), fab.delay * 1000 + 4500);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(fold);
    };
  }, [fab]);

  if (!fab || hiddenOn(path, fab.hide)) return null;
  const digits = whatsappDigits(site);
  if (!digits) return null;
  const href = whatsappLink(digits, fab.message || site?.hero_message || 'Hi AskAlert, I need help.');

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${fab.text} (opens WhatsApp)`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      className={cn(
        'fixed z-40 flex h-14 items-center overflow-visible rounded-full bg-success text-navy-950 shadow-[0_16px_40px_-12px_color-mix(in_srgb,var(--success)_70%,transparent)] transition-all duration-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-950 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
        'bottom-[calc(1rem+env(safe-area-inset-bottom))]',
        fab.side === 'left' ? 'left-[calc(1rem+env(safe-area-inset-left))]' : 'right-[calc(1rem+env(safe-area-inset-right))]',
        shown && !sheet ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-6 opacity-0',
        open ? 'pl-4 pr-5' : 'w-14 justify-center',
      )}
    >
      {fab.motion ? <span aria-hidden className="site-ring pointer-events-none absolute inset-0 rounded-full bg-success" /> : null}
      <WhatsAppIcon size={28} className="relative shrink-0" />
      <span aria-hidden className={cn('relative overflow-hidden whitespace-nowrap text-[15px] font-extrabold transition-[max-width,margin] duration-500', open ? 'ml-2 max-w-52' : 'max-w-0')}>{fab.text}</span>
    </a>
  );
}
