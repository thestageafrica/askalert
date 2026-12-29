import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
vi.mock('./gate', () => ({ Gate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const { UncollectedCase } = await import('./club-uncollected');
const { clubCsv, clubError } = await import('../lib/club');

const row = { id: 'o1', product: 'Lamp', status: 'uncollected', uncollected: { since: '2026-12-20T10:00:00Z', days: 3, contacts: 0, fee_minor: 150000 } };
const show = (over = {}) => renderToStaticMarkup(<UncollectedCase row={{ ...row, ...over }} onClose={() => undefined} onDone={() => undefined} />);

describe('an order nobody collected', () => {
  it('gives staff three choices, and says nothing is charged', () => {
    const html = show();
    for (const words of ['3 days ago', '₦1,500', 'nothing is charged', '>Give more time<', '>Contact the member<', '>Close the case<', 'The order stays paid whatever you choose.']) expect(html).toContain(words);
  });
  it('a closed case shows its note and no choices', () => {
    const html = show({ status: 'uncollected_closed', uncollected: { ...row.uncollected, note: 'Agreed by phone' } });
    expect(html).toContain('Agreed by phone');
    expect(html).not.toContain('Give more time');
  });
  it('the file has the days, and refusals are in words', () => {
    expect(clubCsv('orders', [row])).toMatch(/Days past the last day[^]*3/);
    expect(clubError('contacted_today')).toMatch(/once a day/);
  });
});
