import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { batchSchema } from '../../lib/app/club';
import { ClubHomeEntry, ClubHomePanel } from './home-entry';

const club = { headline: 'Import together', intro: 'One price for every member.', joined: false };
const batch = (id: string) => batchSchema.parse({ id, product_id: `p${id}`, state: 'INTEREST', stage: 'open', name: `Fan ${id}`, description: '', category: 'Home', unit_label: 'fan', demo: false, unit_total_minor: 125750, wished: false });

describe('Ivy Club on the home screens', () => {
  it('shows nothing until the server says the club is on', () => {
    expect(renderToStaticMarkup(<ClubHomeEntry side="import" />)).toBe('');
  });
  it('shows every open shipment in a row under the card, or how it works when none is open', () => {
    const open = renderToStaticMarkup(<ClubHomePanel side="import" club={club} batches={['1', '2', '3', '4', '5'].map(batch)} />);
    expect(open).toContain('Import together');
    expect(open.match(/<article/g)).toHaveLength(5);
    expect(open).toMatch(/href="\/app\/club\/?"/);
    expect(renderToStaticMarkup(<ClubHomePanel side="import" club={club} batches={[]} />)).toContain('Show interest in a product');
  });
  it('sends a vendor to the Export side', () => {
    const html = renderToStaticMarkup(<ClubHomePanel side="export" club={{ ...club, joined: true }} batches={[]} />);
    expect(html).toMatch(/href="\/vendor\/club\/?"/);
    expect(html).toContain('Open Ivy Club');
  });
});
