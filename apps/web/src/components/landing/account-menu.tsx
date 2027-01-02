'use client';

/**
 * The signed-in control on the public header. The name is read from the session into the page and nowhere else: never logged
 * or stored. The picture is the profile photo the person chose for the mode (profile_avatars, approved), otherwise initials.
 * Identity photos are never used.
 */
import { MyId } from '../app/my-id';
import Link from '../site/site-link';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { canEnterVendorMode } from '@askalert/db';
import { getMyProfileAvatar } from '../../lib/app/avatar-remote';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';

export type AccountMenuViewProps = {
  state: 'loading' | 'signed-out' | 'signed-in';
  name: string;
  mode: 'buyer' | 'vendor';
  businessName: string | null;
  isVendor: boolean;
  photoUrl: string | null;
  onSignOut: () => unknown;
  defaultOpen?: boolean;
  /** The person's own user ID. */
  idLine?: ReactNode;
};

export function menuKeyAction(key: string, current: number, count: number): { focus: number } | { close: 'restore' | 'leave' } | null {
  if (key === 'ArrowDown') return { focus: (current + 1) % count };
  if (key === 'ArrowUp') return { focus: (current - 1 + count) % count };
  if (key === 'Home') return { focus: 0 };
  if (key === 'End') return { focus: count - 1 };
  if (key === 'Escape') return { close: 'restore' };
  if (key === 'Tab') return { close: 'leave' };
  return null;
}

/** Ignores further presses while the first is still running. */
export function once(fn: () => unknown): () => void {
  let busy = false;
  return () => {
    if (busy) return;
    busy = true;
    void Promise.resolve(fn()).finally(() => {
      busy = false;
    });
  };
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0]!.charAt(0)}${parts[1]!.charAt(0)}` : (parts[0] ?? 'A').slice(0, 2);
  return letters.toUpperCase();
}

const itemClass =
  'flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm font-semibold text-foreground hover:bg-border/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

export function AccountMenuView(props: AccountMenuViewProps) {
  const [open, setOpen] = useState(Boolean(props.defaultOpen));
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef<'first' | 'last' | null>(null);
  const signOut = useRef(props.onSignOut);
  signOut.current = props.onSignOut;
  const [pressSignOut] = useState(() => once(() => signOut.current()));

  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const show = (focus: 'first' | 'last') => {
    focusOnOpen.current = focus;
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    const list = items();
    if (focusOnOpen.current) list[focusOnOpen.current === 'first' ? 0 : list.length - 1]?.focus();
    focusOnOpen.current = null;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  if (props.state === 'loading') {
    return <span data-testid="account-placeholder" aria-hidden className="size-11 shrink-0 animate-pulse rounded-full bg-surface/10" />;
  }

  if (props.state === 'signed-out') {
    return (
      <Link
        href="/auth/sign-in/"
        className="hidden min-h-11 items-center justify-center rounded-full border border-surface/20 px-4 text-sm font-semibold text-surface/85 transition hover:bg-surface/10 sm:inline-flex"
      >
        Sign in
      </Link>
    );
  }

  const vendorMode = props.mode === 'vendor';
  const links = [
    { href: '/app/', label: 'Open AskAlert' },
    ...(props.isVendor ? [{ href: '/vendor/', label: 'Vendor dashboard' }] : []),
    { href: vendorMode ? '/vendor/account/' : '/app/account/', label: 'Profile and settings' },
  ];

  const onButtonKey = (event: KeyboardEvent) => {
    // Enter and Space reach onClick by themselves.
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      show(event.key === 'ArrowDown' ? 'first' : 'last');
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const onMenuKey = (event: KeyboardEvent) => {
    const list = items();
    if (event.key === ' ') {
      // A link does not follow Space by itself; a menu item should.
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.click();
      return;
    }
    const action = menuKeyAction(event.key, list.indexOf(document.activeElement as HTMLElement), list.length);
    if (!action) return;
    if ('focus' in action) {
      event.preventDefault();
      list[action.focus]?.focus();
      return;
    }
    if (action.close === 'restore') event.preventDefault();
    // Focus goes back to the button first, so Tab carries on from there.
    button.current?.focus();
    setOpen(false);
  };

  return (
    <div ref={root} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show('first'))}
        onKeyDown={onButtonKey}
        className="inline-flex size-11 items-center justify-center overflow-hidden rounded-full bg-orange-500 text-sm font-extrabold text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface"
      >
        {props.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={props.photoUrl} alt="" className="size-full object-cover" />
        ) : (
          <span aria-hidden>{initials(props.name)}</span>
        )}
      </button>
      {open ? (
        <div className="absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl border border-border bg-background p-2 text-foreground shadow-xl">
          <div className="border-b border-border px-3 pb-2 pt-1">
            <p className="truncate text-sm font-extrabold">{props.name}</p>
            <p className="text-xs text-muted-foreground">{vendorMode ? 'Vendor' : 'Buyer'}</p>
            {vendorMode && props.businessName ? <p className="truncate text-xs text-muted-foreground">{props.businessName}</p> : null}
            {props.idLine}
          </div>
          <div ref={menu} role="menu" aria-label="Account" className="pt-1" onKeyDown={onMenuKey}>
            {links.map((link) => (
              <Link key={link.label} role="menuitem" tabIndex={-1} href={link.href} className={itemClass} onClick={() => setOpen(false)}>
                {link.label}
              </Link>
            ))}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={itemClass}
              onClick={() => {
                setOpen(false);
                pressSignOut();
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AccountMenu() {
  const { ready, user, profile, roles, lastMode, signOut } = useAuth();
  const isVendor = canEnterVendorMode(roles);
  const mode = lastMode === 'vendor' && isVendor ? 'vendor' : 'buyer';
  const userId = user?.id ?? null;
  const [business, setBusiness] = useState<{ userId: string; name: string } | null>(null);
  const [photo, setPhoto] = useState<{ key: string; url: string | null } | null>(null);

  useEffect(() => {
    const client = authClient();
    if (!client || !userId || mode !== 'vendor') return undefined;
    let cancelled = false;
    void (async () => {
      const { data } = await client.from('vendor_profiles').select('business_name, display_name').eq('user_id', userId).maybeSingle();
      const row = data as { business_name?: string | null; display_name?: string | null } | null;
      const name = row?.business_name || row?.display_name;
      if (!cancelled && name) setBusiness({ userId, name });
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, userId]);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    void getMyProfileAvatar(mode).then((url) => {
      if (!cancelled) setPhoto({ key: `${userId}:${mode}`, url });
    });
    return () => {
      cancelled = true;
    };
  }, [mode, userId]);

  const metadata = user?.user_metadata as { display_name?: string; full_name?: string } | undefined;

  return (
    <AccountMenuView
      idLine={<MyId look="line" />}
      state={!ready ? 'loading' : user ? 'signed-in' : 'signed-out'}
      name={profile?.displayName || metadata?.display_name || metadata?.full_name || 'Your account'}
      mode={mode}
      businessName={business && business.userId === userId ? business.name : null}
      isVendor={isVendor}
      photoUrl={photo && photo.key === `${userId}:${mode}` ? photo.url : null}
      onSignOut={() => signOut(false)}
    />
  );
}
