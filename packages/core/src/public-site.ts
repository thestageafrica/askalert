import { DEFAULT_SITE_URL } from './web-links';

/**
 * The address people see and share. Every share, copy, canonical, sitemap and invite link starts with it, never with the address
 * the page happens to be open on. It comes from NEXT_PUBLIC_SITE_URL; a value that is not askalert.com (the Cloudflare pages.dev
 * name, the admin address, nothing at all) is not used: the address in our emails is used instead. A local address is kept for local work.
 */
export function publicSite(raw: string | null | undefined): string {
  const value = (raw ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\/(www\.)?askalert\.com$/i.test(value) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(value) ? value.toLowerCase() : DEFAULT_SITE_URL;
}
