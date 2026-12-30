import { describe, expect, it } from 'vitest';
import { WINDOW_COPY } from '@askalert/core';
import { closingTime, parseWindow, windowView } from './whatsapp-window';

const now = Date.parse('2026-12-29T12:00:00Z');
const at = (minutes: number) => windowView({ closesAt: now + minutes * 60_000, endingHours: 3 }, now);

describe('the WhatsApp window', () => {
  it('counts hours and whole minutes', () => {
    expect(at(23 * 60 + 59)).toMatchObject({ state: 'open', left: '23:59' });
    expect(at(181)).toMatchObject({ state: 'open', left: '3:01' });
    expect(at(180)).toMatchObject({ state: 'ending', left: '3:00' });
    expect(at(0.5)).toMatchObject({ state: 'ending', left: '0:01' });
  });
  it('is closed after the time, and when they never wrote', () => {
    expect(at(0)).toMatchObject({ state: 'closed', left: '', closedHours: 0 });
    expect(at(-125)).toMatchObject({ state: 'closed', closedHours: 2 });
    expect(windowView({ closesAt: null, endingHours: 3 }, now)).toMatchObject({ state: 'closed', closedHours: null });
  });
  it('uses the server clock', () => {
    const w = parseWindow({ enabled: true, card: 'full', muted: false, closes_at: '2026-12-29T14:00:00Z', server_now: '2026-12-29T13:00:00Z', ending_hours: 3, pull_up: false }, now);
    expect(w?.closesAt).toBe(now + 3_600_000);
  });
  it('shows nothing for an answer it cannot read', () => {
    expect(parseWindow({ ok: true }, now)).toBeNull();
    expect(parseWindow({ enabled: false, card: 'none', muted: false }, now)).toMatchObject({ enabled: false, pullUp: false });
  });
  it('says "tomorrow" when it ends on the next day in Lagos, whatever the phone thinks', () => {
    const t = (iso: string) => Date.parse(iso);
    expect(closingTime(t('2026-12-30T14:52:00Z'), t('2026-12-30T09:00:00Z'))).toBe('3:52 pm');
    expect(closingTime(t('2026-12-31T14:52:00Z'), t('2026-12-30T14:52:00Z'))).toBe('3:52 pm tomorrow');
    // 23:30 UTC is already the next day in Lagos.
    expect(closingTime(t('2026-12-31T08:00:00Z'), t('2026-12-30T23:30:00Z'))).toBe('9:00 am');
    expect(closingTime(t('2026-12-30T23:10:00Z'), t('2026-12-30T20:00:00Z'))).toBe('12:10 am tomorrow');
  });
  it('never promises that a message will arrive', () => {
    const words = JSON.stringify(WINDOW_COPY, (_k, v: unknown) => (typeof v === 'function' ? String((v as (x: number) => string)(2)) : v));
    expect(words).not.toMatch(/you will (get|receive)|never miss|guarantee|will arrive/i);
  });
});
