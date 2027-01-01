import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Showcase } from '../../lib/app/club';
import { ExportHomeEntry, ExportListBody, ExportSection } from './export-showcase';

const item = (n: number, category = 'Food') => ({ product_id: `p${n}`, name: `Product ${n}`, category, origin_state: 'Ogun', min_units: 500, unit_label: 'kg', demo: false, cover: null });
const data = (more: Partial<Showcase> = {}): Showcase => ({ on: true, home: true, open: false, watching: false, total: 9, categories: ['Crafts', 'Food'], items: Array.from({ length: 9 }, (_, n) => item(n)), ...more });
const home = (more?: Partial<Showcase>) => renderToStaticMarkup(<ExportSection data={data(more)} />);

describe('Export on the buyer home screen', () => {
  it('shows nothing before the answer, while the switch is off, and with no items', () => {
    expect([renderToStaticMarkup(<ExportHomeEntry />), home({ home: false }), home({ on: false }), home({ items: [] })]).toEqual(['', '', '', '']);
  });
  it('shows six items at most, the way to all of them, and the smallest order in its own unit', () => {
    const html = home();
    expect(html.match(/Product \d/g)).toHaveLength(6);
    expect(html).toContain('See all 9');
    expect(html).toContain('Min. order 500 kg<');
    expect(html).toContain('Food · Ogun');
    expect(html).toContain('?id=p0"');
    expect(html).toMatch(/nothing is sold yet.*Crafts.*Coming soon.*Tell me when Export opens/s);
  });
  it('drops "coming soon" and the reminder once Export is open', () => {
    expect(home({ open: true })).not.toMatch(/Coming soon|Tell me when/);
  });
  it('says when the reminder is already saved', () => {
    expect(home({ watching: true })).toMatch(/We will tell you in the app when Export opens.*Stop telling me/s);
  });
});

it('the full list shows every item, and says so when there is nothing or it is off', () => {
  expect(renderToStaticMarkup(<ExportListBody data={data()} />)).toMatch(/Search products.*9 products.*Product 8/s);
  expect(renderToStaticMarkup(<ExportListBody data={data({ items: [] })} />)).toContain('No products are on show yet.');
  expect(renderToStaticMarkup(<ExportListBody data={data({ on: false })} />)).toContain('not on show now');
});
