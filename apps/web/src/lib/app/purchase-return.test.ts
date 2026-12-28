import { describe, expect, it, vi } from 'vitest';
import { checkPurchase, isPurchase, purchaseBack, purchaseMode, PURCHASE_POLLS } from './purchase-return';
import { safeNextPath } from '../auth/safe-next';

const deps = (statuses: string[]) => {
  let n = 0;
  return {
    reconcile: vi.fn(async () => ({ ok: true })),
    poll: vi.fn(async () => ({ ok: true as const, status: { status: statuses[Math.min(n++, statuses.length - 1)] as string } })),
    sleep: async () => {},
  };
};

describe('return after buying credit or a plan', () => {
  it('shows received, failed, cancelled or still confirming', async () => {
    expect(await checkPurchase(deps(['processing', 'paid']), { paymentId: 'p', urlStatus: 'successful' })).toBe('received');
    expect(await checkPurchase(deps(['failed']), { paymentId: 'p' })).toBe('failed');
    expect(await checkPurchase(deps(['pending_payment']), { paymentId: 'p', urlStatus: 'cancelled' })).toBe('cancelled');
    expect(await checkPurchase(deps(['paid']), { paymentId: 'p', urlStatus: 'cancelled' })).toBe('received');
    const slow = deps(['processing']);
    expect(await checkPurchase(slow, { paymentId: 'p', urlStatus: 'successful' })).toBe('slow');
    expect(slow.poll).toHaveBeenCalledTimes(PURCHASE_POLLS);
  });
  it('goes back to the right page in the right mode', () => {
    expect(purchaseBack('credit_topup', purchaseMode('credit_topup', 'vendor')).href).toBe('/vendor/credits/');
    expect(purchaseBack('buyer_starter', purchaseMode('buyer_starter', null)).href).toBe('/app/plan/');
    expect(purchaseBack('vendor_pro', purchaseMode('vendor_pro', undefined)).href).toBe('/vendor/plan/');
    expect([isPurchase('credit_topup'), isPurchase('job_balance')]).toEqual([true, false]);
  });
  it('keeps the payment through sign-in', () => {
    expect(safeNextPath('/checkout/?id=abc&status=completed&tx_ref=r1&name=x')).toBe('/checkout/?id=abc&status=completed&tx_ref=r1');
  });
});
