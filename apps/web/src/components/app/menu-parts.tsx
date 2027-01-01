import { MyIdChips } from './my-id';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@askalert/ui';
import { Avatar } from './avatar';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

const PATHS = {
  requests: 'M8 6h12M8 12h12M8 18h8M4 6h.01M4 12h.01M4 18h.01',
  bookings: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 9 2 2 4-4',
  chat: 'M5 18.5V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3.5ZM9 8.5h6M9 11.5h4',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6M9 12h6',
  support: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2v-2Zm16 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2v-2Zm-3 4c0 1.7-2 2.5-5 2.5',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4.5h4',
  plan: 'M4 7h16v11H4V7Zm0 4h16M8 15h3',
  usage: 'M5 20V11M12 20V4M19 20v-6',
  club: 'M4 16h16l-2 4H6l-2-4Zm2 0V9h12v7M9 9V5h6v4M12 9v7',
  plug: 'M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8Zm5 8v5',
  heart: 'M12 20s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.5C19 15.6 12 20 12 20Z',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.5-11a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 17h.01',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  legal: 'M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3Z',
  leads: 'M4 13h4l1.5 3h5L16 13h4M4 13l2.5-8h11L20 13v6H4v-6Z',
  quote: 'M6 3h8l4 4v14H6V3Zm8 0v4h4M9 13h6M9 17h4',
  money: 'M3 7h18v10H3V7Zm9 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6.5 12h.01M17.5 12h.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2',
  tools: 'M14.5 6.5a4 4 0 0 0-5.2 5.2L4 17l3 3 5.3-5.3a4 4 0 0 0 5.2-5.2L15 12l-3-3 2.5-2.5Z',
  tag: 'M4 4h8l8 8-8 8-8-8V4Zm4 4h.01',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c.6-3.6 3.4-5.5 7-5.5s6.4 1.9 7 5.5',
  store: 'M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9M10 20v-5h4v5',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  signout: 'M14 4h5v16h-5M4 12h11M11 8l4 4-4 4',
  plus: 'M5 4h14v16H5V4Zm7 5v6M9 12h6',
  camera: 'M4 8h3l1.5-2.5h7L17 8h3v11H4V8Zm8 8.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  news: 'M4 4h13v15a1 1 0 0 0 1 1H5a1 1 0 0 1-1-1V4Zm13 4h3v11a1 1 0 0 1-2 0M8 8h5M8 12h5M8 16h5',
} as const;

export type MenuIconName = keyof typeof PATHS;
export type MenuItem = { href: string; label: string; icon: MenuIconName; note?: string; badge?: number; dot?: boolean };
export type MenuSection = { title: string; items: readonly MenuItem[] };

export function MenuIcon({ name, size = 20 }: { name: MenuIconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
      <path d={PATHS[name]} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The dark panel at the top of both menus. It reaches both edges of a phone. */
export function MenuHero({ eyebrow, name, phone, photoUrl, profileHref, children }: {
  eyebrow: string; name: string; phone: string; photoUrl: string | null; profileHref: string; children?: ReactNode;
}) {
  return (
    <section className="relative -mx-4 overflow-hidden rounded-b-[1.75rem] bg-navy-950 px-4 pb-5 pt-6 text-surface shadow-lg md:mx-0 md:rounded-3xl md:p-6">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_70%_at_95%_0%,_var(--glow-orange-strong),_transparent_65%),radial-gradient(90%_90%_at_0%_0%,_var(--navy-700),_transparent_60%)]" />
      <div className="relative">
        <div className="flex items-center gap-4">
          <Avatar name={name} photoUrl={photoUrl} size="lg" className="size-16 rounded-2xl text-lg ring-2 ring-orange-500/70 ring-offset-2 ring-offset-navy-950" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-400">{eyebrow}</p>
            <h1 className="mt-0.5 truncate text-xl font-extrabold tracking-tight">{name}</h1>
            {phone ? <p className="truncate text-sm text-surface/75">{phone}</p> : null}
          </div>
          <Link href={profileHref} aria-label="Edit your profile" className={cn('flex size-11 shrink-0 items-center justify-center rounded-full border border-surface/20 bg-surface/10 text-surface transition hover:bg-surface/20', FOCUS)}>
            <MenuIcon name="settings" />
          </Link>
        </div>
        <MyIdChips />
        {children}
      </div>
    </section>
  );
}

/** Only for someone whose vendor account is approved: everyone else has one side only. */
export function ModeSwitch({ mode, onSwitch }: { mode: 'buyer' | 'vendor'; onSwitch: (mode: 'buyer' | 'vendor') => void }) {
  return (
    <div role="group" aria-label="Choose your side" className="mt-5 flex gap-1 rounded-2xl border border-surface/15 bg-surface/10 p-1">
      {(['buyer', 'vendor'] as const).map((side) => (
        <button key={side} type="button" aria-pressed={mode === side} onClick={() => { if (mode !== side) onSwitch(side); }}
          className={cn('min-h-11 flex-1 rounded-xl text-sm font-extrabold transition', FOCUS, mode === side ? 'bg-orange-500 text-navy-900 shadow-sm' : 'text-surface/80 hover:bg-surface/10')}>
          {side === 'buyer' ? 'Buyer' : 'Vendor'}
        </button>
      ))}
    </div>
  );
}

function Count({ value }: { value: number }) {
  return <span className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full bg-orange-500 px-1.5 text-xs font-extrabold text-navy-900">{value > 9 ? '9+' : value}</span>;
}

/** The four places people go most. */
export function MenuShortcuts({ items }: { items: readonly MenuItem[] }) {
  return (
    <ul className="grid grid-cols-4 gap-2">
      {items.map((item) => (
        <li key={item.label} className="min-w-0">
          <Link href={item.href} className={cn('relative flex min-h-[5.25rem] flex-col items-center justify-center gap-2 rounded-2xl border border-border/60 bg-card px-1 text-center text-xs font-bold text-foreground shadow-sm transition hover:-translate-y-0.5 hover:border-orange-500/50 motion-reduce:transform-none', FOCUS)}>
            <span className="flex size-9 items-center justify-center rounded-xl bg-orange-500/12 text-orange-text"><MenuIcon name={item.icon} /></span>
            <span className="max-w-full truncate">{item.label}</span>
            {item.badge ? <span className="absolute right-1.5 top-1.5"><Count value={item.badge} /></span> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function MenuGroups({ sections }: { sections: readonly MenuSection[] }) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
      {sections.map((section) => (
        <section key={section.title} aria-label={section.title} className="min-w-0">
          <h2 className="mb-2 px-1 text-sm font-extrabold text-foreground">{section.title}</h2>
          <ul className="overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
            {section.items.map((item, index) => (
              <li key={item.label} className={cn(index > 0 && 'border-t border-border/50')}>
                <Link href={item.href} className={cn('group flex min-h-[3.75rem] items-center gap-3 px-3.5 py-2 transition hover:bg-orange-500/5 focus-visible:ring-inset', FOCUS)}>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-card-muted text-foreground transition group-hover:bg-orange-500/15 group-hover:text-orange-text"><MenuIcon name={item.icon} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-foreground">{item.label}</span>
                    {item.note ? <span className="block truncate text-xs text-muted-foreground">{item.note}</span> : null}
                  </span>
                  {item.badge ? <Count value={item.badge} /> : null}
                  {item.dot ? <span role="img" aria-label="New" className="size-2.5 shrink-0 rounded-full bg-orange-500" /> : null}
                  <Chevron />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function MenuSignOut({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn('flex min-h-12 w-full items-center justify-center rounded-2xl border border-border/70 bg-card text-sm font-bold text-danger transition hover:bg-danger/5', FOCUS)}>
      Sign out
    </button>
  );
}

export function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0 text-muted-foreground">
      <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
