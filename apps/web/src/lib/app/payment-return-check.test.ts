import { describe, expect, it, vi } from 'vitest';
import { MAX_POLLS, RECONCILE_EVERY, checkPaymentReturn, type ReturnDeps } from './payment-return-check';

const PAY = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function deps(poll: ReturnDeps['poll'], reconcile?: ReturnDeps['reconcile']) {
  const calls: Array<[string, string | undefined]> = [];
  const d: ReturnDeps = {
    poll,
    reconcile: reconcile ?? (async (id, hint) => { calls.push([id, hint]); return { ok: true }; }),
    sleep: async () => {},
  };
  return { d, calls };
}

describe('payment return check', () => {
  it('the stuck payment: the first look asks the server to verify, and it shows Paid once the row says so', async () => {
    let paid = false;
    const reconcile = vi.fn(async () => { paid = true; return { ok: true }; });
    const { d } = deps(async () => ({ ok: true, status: { status: paid ? 'paid' : 'pending', purpose: 'booking' } }), reconcile);
    const out = await checkPaymentReturn(d, { paymentId: PAY, txRefHint: 'aa_bk_abc_1' });
    expect(reconcile).toHaveBeenCalledWith(PAY, 'aa_bk_abc_1');
    expect(out.status).toBe('paid');
    expect(out.message).toBe('Payment confirmed. Your booking is paid.');
  });

  it('a forged status=completed cannot show Paid: the status word is not an input, the row stays pending', async () => {
    const { d, calls } = deps(async () => ({ ok: true, status: { status: 'pending', purpose: 'booking' } }));
    // The function signature has no place for the URL status; the hint it does take is only the tx_ref.
    const out = await checkPaymentReturn(d, { paymentId: PAY, txRefHint: 'forged_ref' });
    expect(out.status).toBe('pending');
    expect(out.status).not.toBe('paid');
    expect(calls.length).toBe(Math.ceil(MAX_POLLS / RECONCILE_EVERY));
    expect(calls.every(([id]) => id === PAY)).toBe(true);
  });

  it('another buyer\'s payment id: the server refuses the read, so nothing is shown as paid', async () => {
    const { d } = deps(async (id) => (id === OTHER ? { ok: false } : { ok: true, status: { status: 'paid' } }));
    const out = await checkPaymentReturn(d, { paymentId: OTHER, txRefHint: 'aa_bk_abc_1' });
    expect(out.status).toBe('pending');
    expect(out.message).toContain('Could not reach the server');
  });

  it('a failed row shows plain words, never the database reason', async () => {
    const { d } = deps(async () => ({ ok: true, status: { status: 'failed', purpose: 'booking' } }));
    const out = await checkPaymentReturn(d, { paymentId: PAY });
    expect(out.status).toBe('failed');
    expect(out.message).toBe('Payment did not go through. Try again from your request.');
    expect(out.message).not.toMatch(/flutterwave:|failed_reason|_/);
  });

  it('a reconcile call that throws does not stop the status read', async () => {
    const { d } = deps(
      async () => ({ ok: true, status: { status: 'paid', purpose: 'inspection_fee' } }),
      async () => { throw new Error('network'); },
    );
    const out = await checkPaymentReturn(d, { paymentId: PAY });
    expect(out.status).toBe('paid');
    expect(out.message).toContain('Visit fee confirmed');
  });
});
