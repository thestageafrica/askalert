'use client';

/** The 24 hours in which AskAlert may write to this person on WhatsApp. The server decides what shows; this file only counts down. */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WindowSide, WindowState } from '@askalert/core';
import { authClient } from '../auth/supabase-auth';
import { useAuth } from '../auth/auth-provider';
import { webBrowserClient } from '../supabase-browser';

const CHECK_MS = 30_000;
const HOUR = 3_600_000;

const windowSchema = z.object({
  enabled: z.boolean(),
  card: z.enum(['none', 'line', 'full']),
  muted: z.boolean(),
  last_message_at: z.string().nullish(),
  closes_at: z.string().nullish(),
  server_now: z.string().nullish(),
  ending_hours: z.number().nullish(),
  pull_up: z.boolean().nullish(),
  channel: z.boolean().nullish(),
});

export type WhatsAppWindow = {
  enabled: boolean;
  card: 'none' | 'line' | 'full';
  muted: boolean;
  lastMessageAt: string | null;
  /** On this device's clock, so a wrong phone clock does not change the time left. */
  closesAt: number | null;
  endingHours: number;
  pullUp: boolean;
  /** The invitation to our WhatsApp Channel comes with the same answer, so it costs no second call. */
  channel: boolean;
};

export function parseWindow(value: unknown, now: number): WhatsAppWindow | null {
  const parsed = windowSchema.safeParse(value);
  if (!parsed.success) return null;
  const d = parsed.data;
  const offset = d.server_now ? now - Date.parse(d.server_now) : 0;
  return {
    enabled: d.enabled, card: d.card, muted: d.muted, lastMessageAt: d.last_message_at ?? null,
    closesAt: d.closes_at ? Date.parse(d.closes_at) + offset : null, endingHours: d.ending_hours ?? 3, pullUp: d.pull_up === true, channel: d.channel === true,
  };
}

export type WindowView = {
  state: WindowState;
  /** Hours and whole minutes left, as "5:07". Empty when closed. */
  left: string;
  /** Part of the 24 hours that is left, 0 to 1. */
  share: number;
  /** Whole hours since it closed, or null when they never wrote. */
  closedHours: number | null;
};

export function windowView(w: Pick<WhatsAppWindow, 'closesAt' | 'endingHours'>, now: number): WindowView {
  const ms = w.closesAt === null ? 0 : w.closesAt - now;
  if (ms <= 0) return { state: 'closed', left: '', share: 0, closedHours: w.closesAt === null ? null : Math.floor((now - w.closesAt) / HOUR) };
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  return {
    state: ms <= w.endingHours * HOUR ? 'ending' : 'open',
    left: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`,
    share: Math.min(1, ms / (24 * HOUR)),
    closedHours: null,
  };
}

const lagosDay = (at: number): string => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

/** "3:52 pm", or "3:52 pm tomorrow" when it ends on the next day in Lagos. A window lasts 24 hours, so there is no later day. */
export function closingTime(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
  return lagosDay(at) === lagosDay(now) ? time : `${time} tomorrow`;
}

const codeSchema = z.object({ code: z.string().regex(/^[2-9A-Z]{5}$/), expires_at: z.string(), server_now: z.string() });

/**
 * The one-time code in the message WhatsApp opens with. Asked for while the pull-up is open, so the button is a plain link the phone lets
 * through, and asked for again before it runs out. `failed` when the server did not give one.
 */
export function useWindowCode(side: WindowSide, open: boolean): { code: string | null; failed: boolean; retry: () => void } {
  const [state, setState] = useState<{ code: string | null; failed: boolean }>({ code: null, failed: false });
  const [round, setRound] = useState(0);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => {
    if (!open) return;
    let live = true;
    let timer: number | undefined;
    setState({ code: null, failed: false });
    void (async () => {
      const client = authClient() as unknown as SupabaseClient | null;
      const answer = client ? await client.rpc('whatsapp_window_code', { p_side: side }) : null;
      if (!live) return;
      const parsed = codeSchema.safeParse(answer?.data);
      if (!parsed.success) return setState({ code: null, failed: true });
      setState({ code: parsed.data.code, failed: false });
      const left = Date.parse(parsed.data.expires_at) - Date.parse(parsed.data.server_now);
      timer = window.setTimeout(retry, Math.max(30_000, left - 4 * 60_000));
    })();
    return () => { live = false; window.clearTimeout(timer); };
  }, [open, retry, round, side]);
  return { ...state, retry };
}

/** What the card looked like last time on this phone, so its place is kept while the server answers. A word only: none, line or full. One line on a new phone. */
export function useShownBefore(side: WindowSide, card: WhatsAppWindow['card'] | null): WhatsAppWindow['card'] {
  const [seen, setSeen] = useState<WhatsAppWindow['card']>('line');
  useLayoutEffect(() => {
    const kept = window.localStorage.getItem(`aa_window_card_${side}`);
    if (kept === 'none' || kept === 'full') setSeen(kept);
  }, [side]);
  useEffect(() => {
    if (card) window.localStorage.setItem(`aa_window_card_${side}`, card);
  }, [card, side]);
  return seen;
}

export type WindowTap = 'dismissed' | 'opened' | 'mute' | 'unmute';

/** Null until the server has answered. Read again when their message arrives, when the app comes back into view, and every 30 seconds. */
export function useWhatsAppWindow(side: WindowSide): { window: WhatsAppWindow | null; now: number; tap: (action: WindowTap) => Promise<boolean> } {
  const { user } = useAuth();
  const userId = user?.id;
  const [data, setData] = useState<WhatsAppWindow | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    const client = authClient() as unknown as SupabaseClient | null;
    if (!client || !userId) return;
    const { data: answer, error } = await client.rpc('my_whatsapp_window', { p_side: side });
    setNow(Date.now());
    if (!error) setData(parseWindow(answer, Date.now()));
  }, [side, userId]);

  useEffect(() => {
    setData(null);
    void refresh();
  }, [refresh]);

  const enabled = data?.enabled === true;
  useEffect(() => {
    if (!enabled || !userId) return;
    const look = () => { if (document.visibilityState === 'visible') void refresh(); };
    const client = webBrowserClient() as unknown as SupabaseClient | null;
    const channel = client
      ?.channel(`whatsapp-window:${side}:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_window_signals', filter: `user_id=eq.${userId}` }, () => void refresh())
      .subscribe();
    const timer = window.setInterval(look, CHECK_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
      if (client && channel) void client.removeChannel(channel);
    };
  }, [enabled, refresh, side, userId]);

  const tap = useCallback(async (action: WindowTap) => {
    const client = authClient() as unknown as SupabaseClient | null;
    if (!client) return false;
    const { error } = await client.rpc('whatsapp_window_tap', { p_side: side, p_action: action });
    if (!error && action !== 'opened') await refresh();
    return !error;
  }, [refresh, side]);

  return { window: data, now, tap };
}
