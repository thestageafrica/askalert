import { ToastProvider } from '@askalert/ui';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../lib/auth/supabase-auth', () => ({ authClient: () => null }));
const { MyId, MyIdChipsView, MyIdView } = await import('./my-id');

describe('the ID a person sees about themselves', () => {
  it('shows the ID, a Copy button and what it is for', () => {
    const html = renderToStaticMarkup(<MyIdView code="AK-7H3-Q9M" />);
    for (const words of ['Your user ID', 'AK-7H3-Q9M', 'Copy', 'Quote this ID if you contact support.']) expect(html).toContain(words);
    expect(renderToStaticMarkup(<MyIdView code="IVY-4K7Q2" kind="club" />)).toContain('Your membership ID');
  });
  it('the menu chips: both IDs, a copy button each, and the same height while loading', () => {
    const chips = (ids: { user: string | null; club: string | null } | null) => renderToStaticMarkup(<ToastProvider><MyIdChipsView ids={ids} /></ToastProvider>);
    const both = chips({ user: 'AK-7H3-Q9M', club: 'IVY-4K7Q2' });
    for (const words of ['Copy ID AK-7H3-Q9M', 'Copy Club ID IVY-4K7Q2', 'Quote this ID if you contact support.']) expect(both).toContain(words);
    expect(chips({ user: 'AK-7H3-Q9M', club: null })).not.toContain('Club');
    expect(chips(null)).toContain('min-h-7');
  });
  it('shows nothing to a visitor', () => {
    expect(renderToStaticMarkup(<MyId />)).toBe('');
  });
});
