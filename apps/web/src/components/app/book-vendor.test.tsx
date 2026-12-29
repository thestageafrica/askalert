import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { bookMeMessage, bookMeUrl, loadDirectVendor, requestFor } from '../../lib/app/direct-vendor';
import { BookVendorBody } from './book-vendor';
import { DirectVendorNote } from './direct-vendor-note';

const id = '11111111-1111-4111-8111-111111111111';
const vendor = { id, open: true, name: 'Ada Cooling', categories: ['ac'] };

describe('booking one vendor by link', () => {
  it('starts a request that names the vendor, in a category they do', () => {
    const html = renderToStaticMarkup(<BookVendorBody vendor={vendor} choices={[{ slug: 'ac', name: 'AC repair' }]} />);
    expect(html).toContain('What do you need from Ada Cooling?');
    expect(html).toMatch(new RegExp(`href="/app/new/ac/?\\?for=${id}"`));
    expect(requestFor('ac', id)).toBe(`/app/new/ac/?for=${id}`);
  });
  it('says one thing for every closed link, and offers other vendors', async () => {
    const shut = await loadDirectVendor('not-an-id');
    expect(shut?.open).toBe(false);
    const html = renderToStaticMarkup(<BookVendorBody vendor={{ ...vendor, open: false }} choices={[]} />);
    expect(html).toContain('not taking requests right now');
    expect(html).not.toMatch(/block/i);
    expect(html).toContain('/app/new/');
  });
  it('shows on the form who gets the request, with a way out', () => {
    expect(renderToStaticMarkup(<DirectVendorNote vendor={vendor} onRemove={() => undefined} />)).toMatch(/Ada Cooling.*only.*Ask other vendors instead/);
    expect(renderToStaticMarkup(<DirectVendorNote vendor={null} onRemove={() => undefined} />)).toBe('');
  });
  it('is a link the vendor sends themselves, with no rate in the words', () => {
    expect(bookMeMessage(id)).toContain(bookMeUrl(id));
    expect(bookMeMessage(id)).not.toMatch(/commission|%|fee/i);
  });
});
