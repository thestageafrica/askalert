'use client';

/**
 * What staff typed in Admin, Settings, Website, as a signed-out visitor sees it (public_website, migration 555). Read once and kept
 * in memory for at most 5 minutes: never in localStorage or sessionStorage. Empty fields never arrive, so nothing shows as a placeholder.
 */
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { webBrowserClient } from './supabase-browser';
import { getWhatsAppDigits, isWhatsAppPlaceholder } from './site';

const https = z.string().regex(/^https:\/\/[^\s<>"]{4,200}$/);
const contactSchema = z.object({
  legal_name: z.string().max(120).optional(),
  rc_number: z.string().max(12).optional(),
  whatsapp: z.string().regex(/^\+[1-9][0-9]{7,14}$/).optional(),
  support_email: z.string().email().optional(),
  phone: z.string().regex(/^\+[1-9][0-9]{7,14}$/).optional(),
  office_address: z.string().max(300).optional(),
  opening_hours: z.string().max(120).optional(),
  reply_time: z.string().max(120).optional(),
  instagram: https.optional(),
  x: https.optional(),
  facebook: https.optional(),
  linkedin: https.optional(),
  tiktok: https.optional(),
  youtube: https.optional(),
});
const websiteSchema = z.object({
  contact: contactSchema,
  hero_message: z.string().min(2).max(300),
  fab: z.object({
    text: z.string().min(2).max(40),
    message: z.string().min(2).max(300),
    side: z.enum(['left', 'right']),
    delay: z.number().int().min(0).max(20),
    motion: z.boolean(),
    hide: z.array(z.string().regex(/^\/[a-z0-9/_-]{0,60}$/)),
  }).nullable(),
  install_prompt: z.boolean(),
  newsletter: z.boolean(),
  draft_banner: z.boolean(),
  split_max_start: z.number().int().min(0).max(100),
});
export type Website = z.infer<typeof websiteSchema>;
export type WebsiteContact = Website['contact'];

export const DEFAULT_MESSAGE = 'Hi AskAlert, I need help.';
const TTL_MS = 5 * 60 * 1000;
let kept: { at: number; value: Website | null } | null = null;
let inflight: Promise<Website | null> | null = null;

export function parseWebsite(raw: unknown): Website | null {
  const parsed = websiteSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Null when the database cannot be reached: callers then show what the build knows (the WhatsApp number of the build). */
export function fetchWebsite(): Promise<Website | null> {
  if (kept && Date.now() - kept.at < TTL_MS) return Promise.resolve(kept.value);
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const client = webBrowserClient() as unknown as { rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }> } | null;
      if (!client) return null;
      const { data, error } = await client.rpc('public_website');
      return error ? null : parseWebsite(data);
    } catch {
      return null;
    }
  })().then((value) => {
    kept = { at: Date.now(), value };
    inflight = null;
    return value;
  });
  return inflight;
}

/** undefined while asking, null when it could not be read. */
export function useWebsite(): Website | null | undefined {
  const [value, setValue] = useState<Website | null | undefined>(() => (kept && Date.now() - kept.at < TTL_MS ? kept.value : undefined));
  useEffect(() => {
    let live = true;
    void fetchWebsite().then((next) => {
      if (live) setValue(next);
    });
    return () => {
      live = false;
    };
  }, []);
  return value;
}

/** The WhatsApp number to open: the one typed in Admin, else the one the site was built with, else none. Digits only. */
export function whatsappDigits(site: Website | null | undefined): string | null {
  const typed = site?.contact.whatsapp?.replace(/\D/g, '');
  if (typed) return typed;
  return isWhatsAppPlaceholder() ? null : getWhatsAppDigits();
}

/** The text a person typed, tidied: one line of at most 300 characters. It goes into the link and nowhere else. */
export function askText(typed: string, fallback: string = DEFAULT_MESSAGE): string {
  const clean = typed.replace(/\s+/g, ' ').trim().slice(0, 300).trim();
  return clean || fallback;
}

export function whatsappLink(digits: string | null, message: string): string {
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : '/contact/';
}

/** +2348026047303 -> +234 802 604 7303. Other countries keep the + and their digits. */
export function formatPhone(value: string): string {
  const m = /^\+234(\d{3})(\d{3})(\d{4})$/.exec(value);
  return m ? `+234 ${m[1]} ${m[2]} ${m[3]}` : value;
}
