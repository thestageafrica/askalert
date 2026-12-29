import { describe, expect, it } from 'vitest';
import { canConfirmJob, jobIsPast, jobStep } from './confirm-job';
import { remoteRequestToAppRequest, remoteBuyerRequestSchema } from './buyer-remote';

/** A request as the server sends it, with what the rule answered for its booking. */
const fromServer = (booking: Record<string, unknown>) =>
  remoteRequestToAppRequest(remoteBuyerRequestSchema.parse({
    id: 'r1', category_slug: 'cleaning', area_slug: 'lekki', status: 'active', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
    booking: { id: 'b1', vendor_profile_id: 'v1', vendor_name: 'Ada', total_minor: 100, created_at: '2026-12-01T10:00:00Z', state_version: 4, ...booking },
  })).booking!;

describe('the one rule for Confirm job done', () => {
  it.each([
    ['only paid', { status: 'paid', can_confirm: false }, false],
    ['started', { status: 'paid', started_at: '2026-12-02T10:00:00Z', can_confirm: false }, false],
    ['marked done by the vendor', { status: 'paid', started_at: '2026-12-02T10:00:00Z', can_confirm: true }, true],
    ['confirmed', { status: 'completed', buyer_confirmed_at: '2026-12-03T10:00:00Z', can_confirm: false }, false],
    ['completed, but the confirmed time is missing', { status: 'completed', can_confirm: false }, false],
    ['refunded, cancelled or in dispute', { status: 'cancelled', can_confirm: false }, false],
    ['an older server that does not answer', { status: 'completed' }, false],
  ])('%s', (_name, booking, shows) => {
    expect(canConfirmJob(fromServer(booking))).toBe(shows);
  });

  it('no booking, no button', () => {
    expect(canConfirmJob(null)).toBe(false);
  });

  it('a completed booking is a past one, whether or not the time was stored', () => {
    expect(jobIsPast(fromServer({ status: 'completed', can_confirm: false }))).toBe(true);
    expect(jobIsPast(fromServer({ status: 'completed', can_confirm: true }))).toBe(false);
    expect(jobIsPast(fromServer({ status: 'paid', can_confirm: false }))).toBe(false);
  });

  it('shows Started once there is a start time', () => {
    expect(jobStep(fromServer({ status: 'paid' }))).toBe('paid');
    expect(jobStep(fromServer({ status: 'paid', started_at: '2026-12-02T10:00:00Z' }))).toBe('started');
    expect(jobStep(fromServer({ status: 'completed', started_at: '2026-12-02T10:00:00Z' }))).toBe('completed');
  });
});
