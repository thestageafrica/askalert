'use client';

/** The second bell (H25 C): security events, only for staff with the security permission. It looks once a minute, also while the tab is hidden, so the sound still comes. */
import { cn } from '@askalert/ui';
import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { useAdminAuth } from '../lib/admin-auth';
import { adminRpc } from '../lib/admin-rpc';
import { playSecuritySound, soundUnlocked, unlockAdminSounds } from '../lib/admin-sounds';
import { bellSchema, eventLine, type SecurityEvent } from '../lib/security';
import { staffSettingsSchema, type StaffSettings } from '../lib/staff-profile';
import { adminBrowserClient } from '../lib/supabase-browser';
import { SEVERITY } from '../lib/trust';
import { StatusBadge } from './admin-ui';

type Bell = z.infer<typeof bellSchema>;
type Value = { bell: Bell; settings: StaffSettings | null; refresh: () => void; reloadSettings: () => void };
const NONE: Bell = { allowed: false };
const Security = createContext<Value>({ bell: NONE, settings: null, refresh: () => undefined, reloadSettings: () => undefined });
export const useSecurity = () => useContext(Security);

export function SecurityProvider({ children }: { children: ReactNode }) {
  const { user } = useAdminAuth();
  const [bell, setBell] = useState<Bell>(NONE);
  const [settings, setSettings] = useState<StaffSettings | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const prefs = useRef(settings);
  prefs.current = settings;

  const reloadSettings = useCallback(() => {
    const client = adminBrowserClient();
    if (client) void adminRpc(client, 'my_staff_settings').then(({ data }) => { const parsed = staffSettingsSchema.safeParse(data); if (parsed.success) setSettings(parsed.data); });
  }, []);
  const refresh = useCallback(() => {
    const client = adminBrowserClient();
    if (!client) return;
    void adminRpc(client, 'admin_security_bell').then(({ data }) => {
      const parsed = bellSchema.safeParse(data);
      if (!parsed.success) return;
      setBell(parsed.data);
      if (!parsed.data.allowed) return;
      const open = parsed.data.items.filter((item) => item.status === 'open');
      // Each new one, and each time one grows, sounds once. What was there when the page opened stays quiet.
      const marks = open.map((item) => `${item.id}:${item.times}`);
      const fresh = seen.current ? marks.filter((mark) => !seen.current!.has(mark)) : [];
      const first = seen.current === null;
      seen.current = new Set([...(seen.current ?? []), ...marks]);
      const sound = prefs.current;
      const again = Boolean(sound?.security_repeat) && parsed.data.critical > 0 && !first;
      if ((fresh.length > 0 || again) && sound?.security_sound) playSecuritySound(fresh[0] ? `sec:${fresh[0]}` : `sec:again:${Math.floor(Date.now() / 50_000)}`, sound.security_volume);
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    reloadSettings();
    refresh();
  }, [user, refresh, reloadSettings]);
  const allowed = bell.allowed;
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [allowed, refresh]);

  const value = useMemo(() => ({ bell, settings, refresh, reloadSettings }), [bell, settings, refresh, reloadSettings]);
  return <Security.Provider value={value}>{children}</Security.Provider>;
}

export const SEVERITY_EDGE: Record<SecurityEvent['severity'], string> = { critical: 'border-l-danger', high: 'border-l-warning', medium: 'border-l-chart-2', low: 'border-l-border' };
const shortTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });

function Shield() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden><path d="M12 3 5 6v5c0 4.6 3 8 7 10 4-2 7-5.4 7-10V6l-7-3Z" /><path d="M12 8v4.5M12 15.8v.1" /></svg>;
}

export function SecurityBell() {
  const { bell, settings, refresh } = useSecurity();
  const [open, setOpen] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => setQuiet(!soundUnlocked()), []);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  if (!bell.allowed) return null;
  const { unread, critical, items } = bell;
  const toggle = () => {
    setOpen(!open);
    const client = adminBrowserClient();
    if (!open && unread > 0 && client) void adminRpc(client, 'admin_security_seen').then(refresh);
  };
  return (
    <div className="relative" ref={root}>
      <button type="button" aria-expanded={open} aria-label={unread > 0 ? `Security alerts, ${unread} new` : 'Security alerts'} onClick={toggle}
        className={cn('relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-surface/20 bg-surface/10 text-surface lg:border-border lg:bg-surface lg:text-foreground', critical > 0 && 'border-danger lg:border-danger')}>
        <Shield />
        {unread > 0 ? <span className="absolute -right-1 -top-1 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1 text-[10px] font-extrabold text-navy-900">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
      {open ? (
        <div className="fixed inset-x-3 top-[4.25rem] z-50 overflow-hidden rounded-2xl border border-border bg-card p-2 text-foreground shadow-lg sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[min(23rem,calc(100vw-2rem))]">
          <p className="border-b border-border px-2 pb-2 pt-1 text-base font-extrabold">Security{critical > 0 ? <span className="ml-2 rounded-full bg-danger/15 px-2 py-0.5 text-xs">{critical} critical</span> : null}</p>
          {quiet && settings?.security_sound ? <button type="button" className="my-2 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-orange-500 px-3 text-sm font-bold text-navy-900" onClick={() => { unlockAdminSounds(); setQuiet(false); }}>Enable alert sound</button> : null}
          <ul className="max-h-[min(55vh,24rem)] space-y-1 overflow-y-auto py-2 aa-scroll">
            {items.length === 0 ? <li className="px-2 py-6 text-sm text-muted-foreground">{bell.on ? 'Nothing needs a look.' : 'The security log is off. A super admin turns it on under Settings, Features.'}</li> : null}
            {items.map((item) => (
              <li key={item.id}>
                <Link href={`/security/?event=${item.id}`} onClick={() => setOpen(false)} className={cn('block rounded-xl border-l-4 px-3 py-2 hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', SEVERITY_EDGE[item.severity])}>
                  <span className="flex items-start justify-between gap-2"><span className="min-w-0 text-sm font-bold">{item.title}</span><StatusBadge tone={SEVERITY[item.severity].tone}>{SEVERITY[item.severity].label}</StatusBadge></span>
                  <span className="block break-words text-xs text-muted-foreground">{[eventLine(item), shortTime(item.last_at)].filter(Boolean).join(' · ')}</span>
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/security/" onClick={() => setOpen(false)} className="flex min-h-11 items-center justify-center rounded-xl border-t border-border text-sm font-bold hover:bg-card-muted">Open Security</Link>
        </div>
      ) : null}
    </div>
  );
}
