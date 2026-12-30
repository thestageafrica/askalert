import { describe, expect, it } from 'vitest';
import { askedAgo, bookingStep, leadNote, leadStep, placeName, requestAction, shortDate } from './list-cards';
import { requestGroup } from './list-filters';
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

  it('formats places and dates', () => {
    expect(placeName('lagos:lekki-phase-1')).toBe('Lekki Phase 1');
    expect(shortDate('2026-12-17')).toBe('17 Dec');
    expect(shortDate('')).toBeNull();
  });

  it('groups a request, says its age, and one next action', () => {
    const now = new Date('2026-12-30T10:00:00Z');
    expect([askedAgo('2026-12-30T08:00:00Z', now), askedAgo('2026-12-29T22:59:00Z', now), askedAgo('2026-12-24T12:00:00Z', now), askedAgo('2026-11-01T12:00:00Z', now), askedAgo('', now)]).toEqual(['asked today', 'asked yesterday', 'asked 6 days ago', 'asked on 1 Nov', '']);
    expect((['searching', 'asking', 'quotes_ready', 'booked', 'completed'] as const).map((status) => requestGroup({ status }))).toEqual(['active', 'active', 'waiting', 'booked', 'ended']);
    expect(requestGroup({ status: 'completed', ended: 'expired' })).toBe('ended');
    expect(requestGroup({ status: 'completed', underReview: true })).toBe('booked');
    expect(requestAction({ status: 'quotes_ready', quotes: [{} as never] }, false)).toEqual({ text: 'Compare 1 quote', yours: true });
    expect(requestAction({ status: 'completed', ended: 'expired', quotes: [] }, false)).toEqual({ text: 'It ran out of time', yours: false });
    expect(requestAction({ status: 'booked', quotes: [] }, true).yours).toBe(true);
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
