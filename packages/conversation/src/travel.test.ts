import { setServiceSwitches } from '@askalert/catalog';
import { afterEach, describe, expect, it } from 'vitest';
import { draftToNeedPayload } from './create-request';
import { advanceCapture, parseClock } from './machine';
import { createCaptureSession, type CaptureInbound, type CaptureSession } from './types';

const ON = { 'travel-tour': true, 'auto-services/airport-transfer': true };
const tap = (id: string): CaptureInbound => ({ kind: 'tap', id });
const say = (text: string): CaptureInbound => ({ kind: 'text', text });

function run(inbounds: CaptureInbound[], start: CaptureSession = createCaptureSession('t')) {
  let session = start;
  let bodies: string[] = [];
  let rows: string[] = [];
  for (const inbound of inbounds) {
    const result = advanceCapture(session, inbound);
    session = result.session;
    bodies = result.outbound.map((o) => o.body);
    rows = result.outbound.flatMap((o) => (o.kind === 'list' ? o.rows.map((r) => r.title) : []));
  }
  return { session, body: bodies.join(' | '), rows };
}
const start: CaptureSession = createCaptureSession('t');
const toDetails = [tap('category:travel-tour'), tap('type:sedan')];

afterEach(() => setServiceSwitches(null));

describe('Travel & Tour on WhatsApp', () => {
  it('off: no Travel & Tour row, the service is not listed, and tapping or typing it does nothing', () => {
    expect(run([say('hello')]).rows).not.toContain('Travel & Tour');
    const services = run([tap('category:auto-services'), tap('type:sedan')]);
    expect(services.rows).not.toContain('Airport transfer');
    expect(services.rows).toContain('Car rental with driver');
    expect(run([tap('service:airport-transfer')], services.session).session.draft.items).toEqual([]);
    expect(run([tap('category:travel-tour')], start).session.draft.categorySlug).toBeNull();
    expect(run([say('airport pickup in Lekki')]).session.draft.items.map((i) => i.serviceSlug)).not.toContain('airport-transfer');
  });

  it('on: passengers, date, time, pickup place and flight number, then the area', () => {
    setServiceSwitches(ON);
    expect(run([say('hello')]).rows[0]).toBe('Travel & Tour');
    let step = run(toDetails);
    expect(step.body).toContain('How many passengers for Airport transfer?');
    step = run([say('2'), say('20 December')], step.session);
    expect(step.body).toContain('What time');
    step = run([say('soon')], step.session);
    expect(step.body).toContain('Try a time like');
    step = run([say('3:30pm')], step.session);
    expect(step.body).toContain('pick you up');
    step = run([say('Invented Terminal, arrivals')], step.session);
    expect(step.body).toContain('flight number');
    step = run([say('later')], step.session);
    expect(step.session.step).toBe('flight');
    step = run([say('ab 123')], step.session);
    expect(step.session.step).toBe('location_state');
    step = run([tap('state:lagos'), tap('place:lagos:lekki'), tap('budget:skip'), tap('mode:match')], step.session);
    expect(step.body).toContain('Pickup: Invented Terminal, arrivals');
    const payload = draftToNeedPayload(step.session.draft);
    expect(payload).toMatchObject({ categorySlug: 'auto-services', startTime: '15:30', venueText: 'Invented Terminal, arrivals' });
    expect(payload?.items).toEqual([{ serviceSlug: 'airport-transfer', quantity: 2, attributes: { flight_number: 'AB123' } }]);
  });

  it('on: the flight number can be skipped', () => {
    setServiceSwitches(ON);
    const step = run([...toDetails, say('1'), say('20 December'), say('07:00'), say('Invented hotel'), tap('flight:skip')]);
    expect(step.session.step).toBe('location_state');
    expect(step.session.draft.flightNumber).toBe('');
  });

  it('reads clock times', () => {
    expect([parseClock('12am'), parseClock('12pm'), parseClock('15.05'), parseClock('15'), parseClock('25:00')]).toEqual([
      '00:00', '12:00', '15:05', null, null,
    ]);
  });
});
