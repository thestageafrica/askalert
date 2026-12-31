'use client';

/** The WhatsApp Channel and Community links. They are settings, read when a page opens, so a changed link needs no new build. */
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { webSupabaseEnv } from './supabase-browser';

const SOURCES = ['welcome', 'signup', 'home', 'vendor_approved', 'website', 'flyer'] as const;
export type ChannelSource = (typeof SOURCES)[number];
export type ChannelLinks = { on: boolean; channel: string | null; community: string | null };

/** Only WhatsApp's own addresses, so a wrong setting can never send people somewhere else. */
const linksSchema = z.object({
  on: z.boolean(),
  channel: z.string().regex(/^https:\/\/(www\.)?whatsapp\.com\/channel\/[A-Za-z0-9_-]+\/?$/).nullable(),
  community: z.string().regex(/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]+\/?$/).nullable(),
});
const OFF: ChannelLinks = { on: false, channel: null, community: null };
export const parseLinks = (value: unknown): ChannelLinks => {
  const parsed = linksSchema.safeParse(value);
  return parsed.success && parsed.data.on ? parsed.data : OFF;
};

export const channelSource = (src: string | null): ChannelSource | 'other' => SOURCES.find((s) => s === src) ?? 'other';
/** Our own address, never the WhatsApp one: a lost Channel is replaced in Admin and this keeps working. */
export const channelHref = (src: ChannelSource): string => `/channel/?src=${src}`;

async function ask(name: 'channel_public' | 'channel_click', body: Record<string, string>): Promise<unknown> {
  const { url, anonKey } = webSupabaseEnv();
  if (!url || !anonKey) return null;
  try {
    // Kept alive, because the page moves on to WhatsApp straight after a click is counted.
    const res = await fetch(`${url}/rest/v1/rpc/${name}`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', apikey: anonKey }, body: JSON.stringify(body) });
    return res.ok && name === 'channel_public' ? await res.json() : null;
  } catch {
    return null;
  }
}

export const readLinks = async (): Promise<ChannelLinks> => parseLinks(await ask('channel_public', {}));
export const countClick = (src: string | null): void => void ask('channel_click', { p_src: channelSource(src) });

let once: Promise<ChannelLinks> | null = null;
/** Whether the public link may show. Asked for once in a visit, after the page has drawn. */
export function useChannelShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let live = true;
    once ??= readLinks();
    void once.then((links) => { if (live) setShown(links.channel !== null); });
    return () => { live = false; };
  }, []);
  return shown;
}
