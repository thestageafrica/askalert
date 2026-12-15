import { describe, expect, it } from 'vitest';
import { bookingStep, leadNote, leadStep, placeName, requestNote, shortDate } from './list-cards';
import { attributesToSend, inspectionNeed, wantsInspection } from './buyer-request';

describe('list cards', () => {
  it('says what the reader has to do on a lead', () => {
    expect(leadNote({ status: 'new', activeQuote: null })).toEqual({ text: 'Send your quote.', actionNeeded: true });
    expect(leadNote({ status: 'quoted', activeQuote: null }).actionNeeded).toBe(false);
    expect(leadNote({ status: 'booked', activeQuote: null, underReview: true })).toEqual({ text: 'Under review. AskAlert is looking into the dispute.', actionNeeded: false });
    expect(leadStep('expired')).toBeNull();
    expect(leadStep('accepted')).toBe(2);
  });

  it('places a booking on its three steps', () => {
    expect(bookingStep({ status: 'paid', currentStage: 'visit' })).toBe(0);
    expect(bookingStep({ status: 'paid', currentStage: 'service' })).toBe(1);
    expect(bookingStep({ status: 'done', currentStage: null })).toBe(2);
    expect(bookingStep({ status: 'cancelled', currentStage: 'cancelled' })).toBeNull();
  });

  it('formats places, dates and request notes', () => {
    expect(placeName('lagos:lekki-phase-1')).toBe('Lekki Phase 1');
    expect(shortDate('2026-12-17')).toBe('17 Dec');
    expect(shortDate('')).toBeNull();
    expect(requestNote({ status: 'booked', quotes: [] })).toContain('Booked');
  });
});

describe('inspection choice on a request', () => {
  const required = inspectionNeed([{ slug: 'plumbing', inspection_mode: 'required' }]);
  const optional = inspectionNeed([{ slug: 'car-ac', inspection_mode: 'optional' }]);

  it('is ticked for the buyer only where the service usually needs a visit', () => {
    expect(wantsInspection({}, required)).toBe(true);
    expect(wantsInspection({}, optional)).toBe(false);
    expect(wantsInspection({ inspection_requested: false }, required)).toBe(false);
    expect(inspectionNeed([{ slug: 'property-viewing', inspection_mode: 'required' }])).toBe('viewing');
  });

  it('sends the date only with a request for inspection', () => {
    const answers = { problem: 'Leak', inspection_date: '2026-12-17', inspection_time: '10:00', preferred_slots: 'old' };
    expect(attributesToSend(answers, required)).toEqual({
      problem: 'Leak',
      inspection_requested: true,
      inspection_date: '2026-12-17',
      inspection_time: '10:00',
    });
    expect(attributesToSend(answers, optional)).toEqual({ problem: 'Leak', inspection_requested: false });
    expect(attributesToSend(answers, 'none')).toEqual({ problem: 'Leak' });
  });
});
