import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, securityHeaders } from './security-headers';

describe('security headers', () => {
  it('includes core browser hardening headers', () => {
    const keys = securityHeaders.map((header) => header.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'Content-Security-Policy',
        'X-Content-Type-Options',
        'Referrer-Policy',
        'X-Frame-Options',
        'Permissions-Policy',
      ]),
    );
  });

  it('builds a CSP that blocks framing and objects', () => {
    const csp = buildContentSecurityPolicy();
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("default-src 'self'");
  });

  it('allows the site itself to use the camera for live face capture while blocking other hardware', () => {
    const policy = securityHeaders.find((header) => header.key === 'Permissions-Policy')?.value;
    expect(policy).toContain('camera=(self)');
    // The buyer can say a request instead of typing it. With () the browser refuses even after the person allowed it.
    expect(policy).toContain('microphone=(self)');
    expect(policy).toContain('geolocation=()');
  });
});

describe('Turnstile is allowed by the headers that are deployed', () => {
  it.each([
    ['public/_headers', readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8')],
    ['security-headers.ts', buildContentSecurityPolicy()],
  ])('%s allows its script and frame', (_name, policy) => {
    expect(policy).toMatch(/script-src [^;]*https:\/\/challenges\.cloudflare\.com/);
    expect(policy).toMatch(/frame-src [^;]*https:\/\/challenges\.cloudflare\.com/);
  });
});
