import { publicSite } from '@askalert/core';

export const SITE_NAME = 'AskAlert';
export const SITE_TAGLINE = 'Ask. Alert. Delivered.';
export const SITE_DESCRIPTION =
  'Tell AskAlert what you need in Lagos, Nigeria. We ask verified vendors, bring back their offers, and you choose who to hire.';

/** Digits-only placeholder that must never ship in production. */
export const WHATSAPP_PLACEHOLDER = '2348000000000';

/** The one address in every link we hand out. See publicSite: a pages.dev or other address never gets in. */
export function getSiteUrl(): string {
  return publicSite(process.env.NEXT_PUBLIC_SITE_URL);
}

export function getWhatsAppNumber(): string {
  const raw = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.trim();
  if (!raw) {
    return WHATSAPP_PLACEHOLDER;
  }
  return raw;
}

/** Digits only for https://wa.me/ links. */
export function getWhatsAppDigits(): string {
  return getWhatsAppNumber().replace(/\D/g, '');
}

export function isWhatsAppPlaceholder(digits = getWhatsAppDigits()): boolean {
  return digits.length === 0 || digits === WHATSAPP_PLACEHOLDER;
}

/**
 * Fail the production build when WhatsApp still uses the placeholder.
 * Safe to call from next.config during `next build`.
 */
export function assertProductionWhatsAppConfigured(): void {
  if (process.env.NODE_ENV !== 'production') {
    return;
  }
  if (isWhatsAppPlaceholder()) {
    throw new Error(
      `NEXT_PUBLIC_WHATSAPP_NUMBER is missing or still the placeholder (${WHATSAPP_PLACEHOLDER}). Set a real digits-only number before a production build.`,
    );
  }
}

/**
 * Fail the production build when the public site URL points at vercel.app.
 */
export function assertProductionSiteUrlConfigured(): void {
  if (process.env.NODE_ENV !== 'production') {
    return;
  }
  // The setting itself, not the address we fall back to.
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? '').trim().toLowerCase();
  if (siteUrl.includes('vercel.app')) {
    throw new Error(
      `NEXT_PUBLIC_SITE_URL must be the public domain (e.g. https://www.askalert.com), not a vercel.app address. Got: ${siteUrl}`,
    );
  }
  if (!/^https:\/\//i.test(siteUrl)) {
    throw new Error(
      `NEXT_PUBLIC_SITE_URL must be an https URL in production. Got: ${siteUrl}`,
    );
  }
}

export function getWhatsAppUrl(message?: string): string {
  const base = `https://wa.me/${getWhatsAppDigits()}`;
  if (!message) {
    return base;
  }
  return `${base}?text=${encodeURIComponent(message)}`;
}
