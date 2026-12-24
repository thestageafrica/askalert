import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { reconcilePayment } from '../../lib/checkout-remote';
import type { AskAlertSupabase } from '@askalert/db';

const page = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');

describe('a status written in the address', () => {
  it('is never sent to the server check, which gets only the payment and the reference', async () => {
    const invoke = vi.fn(async (_name: string, _options: { body: unknown }) => ({
      data: { ok: true, outcome: 'pending_payment', status: 'pending_payment' },
      error: null,
    }));
    const result = await reconcilePayment({ functions: { invoke } } as unknown as AskAlertSupabase, 'p1', 'AA-1');
    expect(invoke.mock.calls[0]?.[0]).toBe('reconcile-payment');
    expect(invoke.mock.calls[0]?.[1].body).toEqual({ payment_id: 'p1', tx_ref: 'AA-1' });
    expect(result).toMatchObject({ ok: true, status: 'pending_payment' });
  });

  it('cannot mark anything paid: paid comes from the invoice the server returned', () => {
    expect(page).toContain('const sv  = statusVariant(invoice.status, invoice.lock_reason);');
    expect(page).toContain("const isPaid       = sv === 'paid';");
    expect(page).toContain('if (isPaid && celebratePaid) {');
    expect(page).not.toMatch(/statusVariant\([^)]*urlStatus|isPaid\s*=[^;]*urlStatus|setInvoice\([^)]*urlStatus/);
  });

  it('a signed-out visit goes to sign-in with the whole address, filtered to the known parameters', () => {
    expect(page).toContain("withNext('/auth/sign-in/', `/checkout/${window.location.search}`)");
    expect(page).not.toContain("encodeURIComponent('/checkout/?id=' + paymentId)");
  });
});
