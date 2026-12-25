import { setServiceSwitches } from '@askalert/catalog';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyBuyerRequestDraft, validateBuyerStep } from './buyer-request';
import { buildServiceIndex } from './service-search';

const auto = [{ slug: 'auto-services', name: 'Auto Services', status: 'live' }];
const listed = () => buildServiceIndex(auto).map((e) => e.serviceSlug);
afterEach(() => setServiceSwitches(null));

describe('airport pickup in the app', () => {
  it('is not listed while off and is listed while on; other services are unchanged', () => {
    const off = listed();
    expect(off).not.toContain('airport-transfer');
    expect(off).toContain('car-rental-with-driver');
    setServiceSwitches({ 'auto-services/airport-transfer': true });
    expect(listed().filter((s) => s !== 'airport-transfer')).toEqual(off);
    expect(listed()).toContain('airport-transfer');
  });

  it('needs a time and a pickup place; the flight number is optional but checked', () => {
    const draft = (patch: object, flight?: string) =>
      emptyBuyerRequestDraft({
        startDate: '2030-12-20',
        items: [{ serviceSlug: 'airport-transfer', quantity: 2, attributes: flight ? { flight_number: flight } : {} }],
        ...patch,
      });
    const check = (d: ReturnType<typeof draft>) => validateBuyerStep('date', d, { scheduled: true });
    expect(check(draft({}))).toBe('Pick a pickup time.');
    expect(check(draft({ startTime: '15:30' }))).toBe('Say where to pick you up.');
    const full = { startTime: '15:30', venueText: 'Invented Terminal' };
    expect(check(draft(full))).toBeNull();
    expect(check(draft(full, 'AB123'))).toBeNull();
    expect(check(draft(full, 'soon'))).toMatch(/flight number/);
    expect(validateBuyerStep('date', draft({}))).toBeNull();
  });
});
