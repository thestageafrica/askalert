import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../lib/auth/supabase-auth', () => ({ authClient: () => null }));
const { MyId, MyIdView } = await import('./my-id');

describe('the ID a person sees about themselves', () => {
  it('shows the ID, a Copy button and what it is for', () => {
    const html = renderToStaticMarkup(<MyIdView code="AK-7H3-Q9M" />);
    for (const words of ['Your user ID', 'AK-7H3-Q9M', 'Copy', 'Quote this ID if you contact support.']) expect(html).toContain(words);
    expect(renderToStaticMarkup(<MyIdView code="IVY-4K7Q2" kind="club" />)).toContain('Your membership ID');
  });
  it('shows nothing to a visitor', () => {
    expect(renderToStaticMarkup(<MyId />)).toBe('');
  });
});
