import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SERVED_PATHS, absoluteWebUrl, webLinks } from '@askalert/core';
import { safeNextPath, withNext } from './auth/safe-next';

const ID = '11111111-1111-4111-8111-111111111111';
const app = join(__dirname, '..', 'app');

/** Every builder the apps, emails, WhatsApp and push use, called with an id. */
const built: string[] = [
  ...Object.entries(webLinks)
    .filter(([name]) => name !== 'notificationSettings')
    .flatMap(([, entry]) =>
      typeof entry === 'function'
        ? [(entry as (a: string) => string)(ID)]
        : Object.values(entry).map((fn) => (fn as (a: string) => string)(ID)),
    ),
  webLinks.notificationSettings('buyer'),
  webLinks.notificationSettings('vendor'),
];

/** Pages anyone can open without signing in. Everything else under /app and /vendor asks and comes back. */
const PUBLIC_PAGES = ['/unsubscribe/'];

describe('link audit', () => {
  it('every served path is a page in the web build', () => {
    for (const path of SERVED_PATHS) expect(existsSync(join(app, path, 'page.tsx')), path).toBe(true);
  });

  it('every built link is on the one origin, carries only ids, and is a page', () => {
    for (const path of built) {
      const url = new URL(absoluteWebUrl(path));
      expect(url.origin, path).toBe('https://www.askalert.com');
      expect(SERVED_PATHS, path).toContain(url.pathname);
      for (const [name, value] of url.searchParams) {
        expect(['id', 'quote', 'lead', 'tx_ref'], path).toContain(name);
        expect(value, path).toBe(ID);
      }
    }
  });

  it('a signed-out visitor is sent to sign in and then back to the same link', () => {
    for (const path of built) {
      if (PUBLIC_PAGES.includes(path)) continue;
      expect(safeNextPath(path), path).toBe(path);
    }
    const claim = `/auth/claim/?token=${ID}`;
    expect(safeNextPath(claim)).toBe(claim);
    const pay = webLinks.invoice(ID);
    expect(withNext('/auth/complete-profile/', pay)).toBe(`/auth/complete-profile/?next=${encodeURIComponent(pay)}`);
  });
});
