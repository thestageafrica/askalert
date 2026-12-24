import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('admin headers', () => {
  it('allow the Turnstile script and frame', () => {
    const policy = readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8');
    expect(policy).toMatch(/script-src [^;]*https:\/\/challenges\.cloudflare\.com/);
    expect(policy).toMatch(/frame-src [^;]*https:\/\/challenges\.cloudflare\.com/);
  });
});
