import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { countdownText, dollars, itemHref, itemSchema, type ClubImage } from '../../lib/app/club';
import { stepTo } from '../chat/image-viewer';
import { Carousel, ThumbRow } from './carousel';
import { DollarNote } from './dollar';
import { ItemBody } from './item-view';
import { ProgressBar, SavingNote, Stars, Timeline } from './parts';
import { takePhotos } from './photo-picker';
import { budgetMinor } from './requests';

const pic = (id: string, over: Partial<ClubImage> = {}): ClubImage => ({ id, path: `product/${id}.jpg`, thumb: `product/${id}_small.jpg`, alt: `Alt ${id}`, cover: id === 'a', status: 'clean', reason: null, ...over });
const file = (type = 'image/jpeg') => new File(['x'], 'a', { type });
const item = itemSchema.parse({
  product_id: 'p', batch_id: 'b', side: 'import', name: 'Fan', description: 'A fan', category: 'Home', demo: false, unit_label: 'fan', units_per_carton: 1, min_units: 1, max_units: 5,
  details: { about: 'Quiet.', faq: [{ q: 'Loud?', a: 'No.' }] }, images: [pic('a'), pic('b')], variants: [{ id: 'v', size: '', colour: 'Red', max_per_member: 2 }], wished: false,
  state: 'PAYMENT_OPEN', stage: 'open', price: { unit_minor: 100000, shipping_minor: 20000, duties_minor: 0, handling_minor: 5000, vat_minor: 750, total_minor: 125750, dollar_rate_minor: 160000, rate_date: '2026-12-01T00:00:00Z' },
  progress: { units: 3, target: 10, percent: 30, paid: true }, deadline: { at: '2026-12-30T00:00:00Z', for: 'payment', seconds_left: 90000 }, mine: null,
});

describe('Ivy Club screens', () => {
  it('shows the cover first, every picture in the strip, and its alt text', () => {
    const html = renderToStaticMarkup(<Carousel images={[pic('a'), pic('b'), pic('c')]} name="Fan" />);
    expect(html).toContain('1 / 3');
    expect(html.indexOf('Open full size: Alt a')).toBeLessThan(html.indexOf('Open full size: Alt b'));
    expect(html.match(/aria-label="Show Alt /g)).toHaveLength(3);
    expect(html).toMatch(/aria-current="true"/);
    expect(renderToStaticMarkup(<Carousel images={[pic('a')]} name="Fan" />)).not.toContain('Next picture');
    expect([stepTo(0, -1, 3), stepTo(2, 1, 3), stepTo(1, 1, 3)]).toEqual([0, 2, 2]);
  });
  it('fills the bar by the server percentage and says it in words', () => {
    const html = renderToStaticMarkup(<ProgressBar progress={{ units: 3, target: 10, percent: 30, paid: true }} unit="fan" />);
    expect(html).toContain('aria-valuenow="30"');
    expect(html).toContain('width:30%');
    expect(html).toContain('3 of 10 fans ordered');
  });
  it('takes pictures up to the limit and only the right kinds', () => {
    expect(takePhotos([file()], [file(), file(), file()], 3)).toMatchObject({ photos: { length: 3 }, problem: 'You can add up to 3 pictures.' });
    expect(takePhotos([], [file('application/pdf')], 3)).toMatchObject({ photos: { length: 0 }, problem: 'Use JPEG, PNG or WebP pictures only.' });
    expect(takePhotos([], [file(), file()], null).problem).toBeNull();
  });
  it('counts down in words and stops at zero', () => {
    expect([countdownText(90000), countdownText(3725), countdownText(61), countdownText(0)]).toEqual(['1 day 1 hour', '1 hour 2 minutes', '1 minute 1 second', '']);
  });
  it('shows the product page with cost lines, option, and no saving unless one is sent', () => {
    const html = renderToStaticMarkup(<ItemBody item={item} onChange={() => undefined} />);
    for (const text of ['Fan', 'Red', 'Share of shipping', 'VAT on AskAlert’s fee only', 'Loud?', 'Order for']) expect(html).toContain(text);
    expect(html).not.toContain('Duties');
    expect(html).not.toContain('less</span> than');
    expect(renderToStaticMarkup(<SavingNote saving={{ saving_minor: 50000, compared_with: 'a Lagos shop', checked_on: '2026-12-01' }} />)).toMatch(/less<\/span> than a Lagos shop, checked on/);
    expect(renderToStaticMarkup(<ItemBody item={item} onChange={() => undefined} preview />)).not.toContain('Order for');
  });
  it('says when a picture is being checked, and hides one that was not accepted', () => {
    const html = renderToStaticMarkup(<ThumbRow images={[pic('a', { status: 'scanning' }), pic('b', { status: 'rejected', path: null })]} name="Mine" />);
    expect(html).toContain('Being checked');
    expect(html).toContain('Not accepted');
  });
  it('reads money, stars, steps and links', () => {
    expect([budgetMinor('25,000'), budgetMinor(''), budgetMinor('2.5')]).toEqual([2500000, null, undefined]);
    expect(dollars(1050)).toBe('$10.50');
    expect(renderToStaticMarkup(<DollarNote dollar={{ usd_cents: 1050, naira_minor: 1680000, rate_minor: 160000, rate_date: '2026-12-01T00:00:00Z' }} />)).toMatch(/\$10\.50.*16,800.*1,600/);
    expect(renderToStaticMarkup(<Stars tenths={45} />)).toContain('4.5 out of 5');
    expect(renderToStaticMarkup(<Timeline steps={[{ step: 'ordered', state: 'next', at: null, expected: null, note: '' }]} />)).toContain('Date to follow');
    expect([itemHref('x'), itemHref('x', 'export')]).toEqual(['/app/club/item/?id=x', '/vendor/club/item/?id=x']);
  });
});
