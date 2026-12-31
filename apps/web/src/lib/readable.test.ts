import { describe, expect, it } from 'vitest';
import { areaLabel, categoryLabel, isReadable, readableTitle, summaryField, summaryLines, visitTime, writtenDate } from './readable';

const WA = 'home-care · apartment · 3 units of AC servicing · 2026-12-20 · lagos:lekki-phase-1';
const CONFIRM = 'Please confirm your ask:\n• Home care · Apartment\n• 3 units of AC servicing\n• 2026-12-20 09:00 · lekki-phase-1\n• \n• Mode: relay';
const APP = 'Home care · Apartment\n3 units of AC servicing\nProblem: It drips on the floor\nNeeded: 20 Dec 2026, 10:00\nLekki Phase 1, Lagos';

describe('readable titles', () => {
  it('keeps the buyer’s own title when it reads well', () => {
    expect(readableTitle({ title: 'Apartment · AC servicing', categorySlug: 'home-care' })).toBe('Apartment · AC servicing');
    expect(isReadable('Need a two-bedroom flat with self-check-in')).toBe(true);
  });
  it('builds one from what was asked for when the title is a slug, a raw date or empty', () => {
    const items = [{ serviceSlug: 'ac-servicing', serviceName: 'Ac Servicing', quantity: 3 }];
    for (const title of ['', null, 'home care request', WA, CONFIRM, '2026-12-20 job', 'lagos:lekki-phase-1']) {
      const made = readableTitle({ title, items, categorySlug: 'home-care' });
      expect(made).toMatch(/^3 .*AC servicing$/i);
      expect(made).not.toMatch(/home-care|2026-|lagos:|confirm/i);
    }
    expect(readableTitle({ items: [...items, ...items], categorySlug: 'home-care' })).toMatch(/\+ 1 more$/);
  });
  it('reads it out of the summary for a vendor, and falls back to the category’s name', () => {
    for (const summary of [WA, CONFIRM, APP]) expect(readableTitle({ summary, categorySlug: 'home-care' })).toBe('3 units of AC servicing');
    expect(readableTitle({ categorySlug: 'home-care' })).toBe(categoryLabel('home-care'));
    expect(categoryLabel('home-care')).not.toContain('-');
    expect(categoryLabel('not-in-the-catalog')).toBe('Not in the catalog');
    expect(readableTitle({ summary: 'Booking' , categorySlug: 'home-care' })).toBe('Booking');
  });
});

describe('the cleaned summary', () => {
  it('has no mode, no slug, no raw date and no empty bullet', () => {
    expect(summaryLines(CONFIRM)).toEqual(['Home care · Apartment', '3 units of AC servicing', 'Needed: 20 Dec 2026, 09:00', 'Lekki Phase 1']);
    const wa = summaryLines(WA);
    expect(wa[0]).toBe(`${categoryLabel('home-care')} · Apartment`);
    expect(wa.slice(1)).toEqual(['3 units of AC servicing', 'Needed: 20 Dec 2026', 'Lekki Phase 1']);
    expect(summaryLines(APP)).toEqual(APP.split('\n'));
    expect(summaryLines('Mode: autopilot\nBudget up to ₦20,000\n•')).toEqual([]);
  });
  it('reads a stored time in Lagos and takes internal ids out', () => {
    expect(writtenDate('2026-12-31T15:17:50.123Z')).toBe('31 Dec 2026, 16:17');
    expect(summaryLines('Come by 2026-12-31T15:17:50Z please')).toEqual(['Come by 31 Dec 2026, 16:17 please']);
    expect(summaryLines('Paint the hall 0b8a1c1e-1111-4222-8333-123456789abc')).toEqual(['Paint the hall']);
    expect(visitTime('2027-01-01T15:00:00Z')).toBe('Fri 1 Jan, 16:00');
    expect(visitTime(null)).toBeNull();
  });
  it('leaves the buyer’s own words alone', () => {
    expect(summaryLines('Problem: the self-check-in door is stuck')).toEqual(['Problem: the self-check-in door is stuck']);
    expect([areaLabel('lagos:lekki-phase-1'), areaLabel('ikate-elegushi'), areaLabel('')]).toEqual(['Lekki Phase 1', 'Ikate Elegushi', null]);
  });
  it('leaves out a date the old filter hid, and finds one line by its name', () => {
    expect(summaryLines('home-care · apartment · 3 units of AC servicing · [number hidden] · lagos:lekki-phase-1').join(' ')).not.toMatch(/hidden|home-care|lagos:/);
    expect(summaryLines('• Mode: relay\n• Needed: [number hidden]:00\n• Problem: call [number hidden]')).toEqual(['Problem: call [number hidden]']);
    expect(summaryField('Needed: 2026-12-20\nProblem: leak', 'Needed')).toBe('20 Dec 2026');
    expect(summaryField('Problem: leak', 'Needed')).toBeNull();
  });
});
