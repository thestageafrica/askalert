import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ user: null, profile: null }) }));
import { InterestForm, PlanRow, YourProducts, startWith } from './club-export-view';

const saved = [{ role: 'exporter' as const, categories: ['Cocoa', 'Cashew'], volume_band: 'medium', state: 'Ogun', business_name: 'Ada Farms', sent_at: '2026-12-28T10:00:00Z' }];
const none = () => undefined;

describe('the Ivy Club Export page', () => {
  it('opens the form with the saved answers, volume and business name too', () => {
    const html = renderToStaticMarkup(<InterestForm saved={saved} onSaved={none} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Exporter/);
    for (const value of ['value="Cocoa, Cashew"', 'value="Ogun"', 'value="Ada Farms"']) expect(html).toContain(value);
    expect(html).toMatch(/<option value="medium" selected="">Medium/);
    expect(html).toContain('Update my details');
    expect(startWith(saved, 'producer')).toEqual({ offers: '', volume: 'unsure', state: '', business: '' });
  });
  it('says whether the vendor plan counts, with the name of the real plan', () => {
    const row = (plan: Parameters<typeof PlanRow>[0]['plan']) => renderToStaticMarkup(<PlanRow plan={plan} />);
    const active = row({ name: 'Any Tier', active: true, needed: true, hidden: 0 });
    expect(active).toContain('Export needs an active vendor plan');
    expect(active).toContain('Your Any Tier plan is active');
    expect(active).not.toContain('See plans');
    const none = row({ name: null, active: false, needed: true, hidden: 2 });
    for (const text of ['You do not have an active plan', 'See plans', 'Renew to show your Export products again']) expect(none).toContain(text);
    expect(row({ name: 'Any Tier', active: false, needed: true, hidden: 0 })).toContain('AskAlert gave you the Any Tier plan');
    expect(row({ name: null, active: false, needed: false, hidden: 0 })).toBe('');
  });
  it('shows what was sent in plain words, with Update, and the form only when nothing was sent', () => {
    const html = renderToStaticMarkup(<YourProducts saved={saved} onSaved={none} />);
    expect(html).toMatch(/Cocoa, Cashew from Ogun.*Under review.*Sent 28 Dec · Exporter · Medium volume · Ada Farms/);
    expect(html).toContain('>Update<');
    expect(html).not.toContain('Volume you can supply');
    const empty = renderToStaticMarkup(<YourProducts saved={[]} onSaved={none} />);
    expect(empty).toContain('Send my details');
    expect(empty).not.toContain('Under review');
  });
});
