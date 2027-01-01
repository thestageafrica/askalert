import { describe, expect, it } from 'vitest';
import { publicSite } from './public-site';
import { DEFAULT_SITE_URL } from './web-links';

describe('publicSite', () => {
  it('keeps the public domain and a local address, without the last slash', () => {
    expect(publicSite('https://askalert.com/')).toBe('https://askalert.com');
    expect(publicSite('https://www.askalert.com')).toBe('https://www.askalert.com');
    expect(publicSite('http://localhost:3000')).toBe('http://localhost:3000');
  });
  it('never lets another address into a link', () => {
    for (const raw of [undefined, null, '', 'https://askalert.pages.dev', 'https://x.vercel.app', 'https://admin.askalert.com', 'http://askalert.com', 'https://askalert.com.evil.example']) expect(publicSite(raw)).toBe(DEFAULT_SITE_URL);
  });
});
