'use client';

/**
 * The Install AskAlert pull-up (switch install_prompt_enabled, off by default). It shows after about 10 seconds or once the visitor
 * scrolls past the hero, whichever is first; never on sign-in, checkout, the legal pages, inside the installed app, or when the
 * browser cannot install. Chrome and Android: the browser's own install window. iPhone Safari: two steps with small pictures.
 * A computer: a small bar instead of a sheet. "Not now" hides it for 14 days, then 30. Focus stays inside; Esc closes it.
 * The Get the app section can open it at any time (even with the switch off it only opens the way to install, never by itself).
 */
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@askalert/ui';
import { INSTALL_SHEET_EVENT, OPEN_INSTALL_EVENT, installWay, promptInstall, snooze, snoozed } from '../../lib/install';
import { CloseIcon, ShareIcon, SquarePlusIcon } from './icons';

const NEVER = ['/auth', '/checkout', '/terms', '/privacy', '/newsletter', '/unsubscribe'];

export function InstallSheet({ enabled }: { enabled: boolean }) {
  const path = (usePathname() ?? '/').replace(/\/+$/, '') || '/';
  const [open, setOpen] = useState(false);
  const [ios, setIos] = useState(false);
  const [menu, setMenu] = useState(false);
  const [desk, setDesk] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const blocked = NEVER.some((p) => path === p || path.startsWith(`${p}/`));

  const show = useCallback((asked: boolean) => {
    const way = installWay();
    if (way === 'installed' || (way === 'none' && !asked)) return;
    if (!asked && snoozed()) return;
    before.current = document.activeElement as HTMLElement | null;
    setIos(way === 'ios');
    setMenu(way === 'none');
    setDesk(window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches);
    setOpen(true);
  }, []);

  // By itself: only with the switch on.
  useEffect(() => {
    if (!enabled || blocked) return undefined;
    const timer = window.setTimeout(() => show(false), 10_000);
    const onScroll = () => {
      const hero = document.getElementById('hero-title')?.closest('section');
      const edge = hero ? hero.getBoundingClientRect().bottom : window.innerHeight;
      if (edge < 0) {
        show(false);
        window.removeEventListener('scroll', onScroll);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, [enabled, blocked, show]);

  // Asked for, from the Get the app section.
  useEffect(() => {
    const onAsk = () => show(true);
    window.addEventListener(OPEN_INSTALL_EVENT, onAsk);
    return () => window.removeEventListener(OPEN_INSTALL_EVENT, onAsk);
  }, [show]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent(INSTALL_SHEET_EVENT, { detail: open }));
    if (!open) {
      before.current?.focus?.();
      return undefined;
    }
    panel.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
      if (e.key !== 'Tab' || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>('button, a')];
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const notNow = () => {
    snooze();
    setOpen(false);
  };
  const install = async () => {
    await promptInstall();
    setOpen(false);
  };
  const canPrompt = !ios && !menu;

  return (
    <div className={cn('fixed inset-x-0 bottom-0 z-[60] flex justify-center', desk ? 'pointer-events-none p-4' : 'bg-navy-950/40 backdrop-blur-[2px] inset-y-0 items-end')} onClick={desk ? undefined : (e) => e.target === e.currentTarget && setOpen(false)}>
      <div
        ref={panel}
        role="dialog"
        aria-modal={!desk}
        aria-labelledby="install-title"
        className={cn(
          'pointer-events-auto w-full border border-border bg-card text-foreground shadow-[0_-20px_60px_-30px_rgba(0,0,0,0.6)] [animation:window-sheet-up_0.35s_ease-out_both] motion-reduce:[animation:none]',
          desk ? 'flex max-w-2xl items-center gap-4 rounded-2xl p-3 pl-4' : 'max-w-lg rounded-t-[1.75rem] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]',
        )}
      >
        <img src="/brand/askalert-icon.png" alt="" width={56} height={56} className={cn('shrink-0 rounded-2xl', desk ? 'size-11' : 'size-14')} />
        <div className={cn('min-w-0', desk ? 'flex-1' : 'mt-3')}>
          <p id="install-title" className="text-lg font-extrabold">Install AskAlert</p>
          <p className="text-sm text-muted-foreground">Free. No app store needed.</p>
          {ios && !desk ? (
            <ol className="mt-4 space-y-3 text-sm">
              <li className="flex items-center gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-subtle text-chart-2"><ShareIcon size={22} /></span><span><b>1.</b> Tap <b>Share</b> at the bottom of Safari.</span></li>
              <li className="flex items-center gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-subtle text-foreground"><SquarePlusIcon size={22} /></span><span><b>2.</b> Tap <b>Add to Home Screen</b>, then <b>Add</b>.</span></li>
            </ol>
          ) : null}
          {menu ? <p className="mt-2 text-sm text-muted-foreground">Open your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>. Chrome, Edge and Samsung Internet can install AskAlert.</p> : null}
          {ios && desk ? <p className="text-sm text-muted-foreground">Open askalert.com on your phone to add it to your home screen.</p> : null}
        </div>
        <div className={cn('flex items-center gap-2', desk ? 'shrink-0' : 'mt-5 flex-col items-stretch')}>
          {canPrompt ? (
            <button type="button" onClick={() => void install()} className="inline-flex min-h-12 items-center justify-center rounded-full bg-gradient-to-r from-orange-500 to-orange-400 px-6 text-[15px] font-extrabold text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2">Install</button>
          ) : null}
          <button type="button" onClick={notNow} className="inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-bold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Not now</button>
          {desk ? <button type="button" onClick={() => setOpen(false)} className="inline-flex size-11 items-center justify-center rounded-full hover:bg-surface-subtle"><span className="sr-only">Close</span><CloseIcon size={18} /></button> : null}
        </div>
      </div>
    </div>
  );
}
