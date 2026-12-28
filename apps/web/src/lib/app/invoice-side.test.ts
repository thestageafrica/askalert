import { describe, expect, it } from 'vitest';
import { listBuyerPayments, type BuyerPaymentRow } from './buyer-remote';

const row = (id: string, purpose: string, side?: 'buyer' | 'vendor') => ({
  id, purpose, amount_minor: 100_000, currency: 'NGN', status: 'paid', description: '', created_at: '2026-12-10T10:00:00Z', ...(side ? { side } : {}),
});
const client = (rows: Partial<BuyerPaymentRow>[]) => ({ rpc: async () => ({ data: rows, error: null }) }) as unknown as Parameters<typeof listBuyerPayments>[0];
const ids = async (rows: Partial<BuyerPaymentRow>[], side: 'buyer' | 'vendor') => {
  const res = await listBuyerPayments(client(rows), side);
  return res.ok ? res.items.map((p) => p.id) : res.error;
};

const ROWS = [
  row('buyer-topup', 'credit_topup', 'buyer'), row('vendor-topup', 'credit_topup', 'vendor'),
  row('buyer-plan', 'plan', 'buyer'), row('vendor-plan', 'plan', 'vendor'),
  row('starter', 'buyer_starter', 'buyer'), row('pro', 'vendor_pro', 'vendor'), row('job', 'service_payment', 'buyer'),
];

describe('invoice lists', () => {
  it('buyer mode shows no vendor invoice', async () => {
    expect(await ids(ROWS, 'buyer')).toEqual(['buyer-topup', 'buyer-plan', 'starter', 'job']);
  });
  it('vendor mode shows no buyer invoice', async () => {
    expect(await ids(ROWS, 'vendor')).toEqual(['vendor-topup', 'vendor-plan', 'pro']);
  });
  it('still lists every invoice once, on the older database that does not name the side', async () => {
    const old = [row('pro', 'vendor_pro'), row('topup', 'credit_topup')];
    expect([await ids(old, 'vendor'), await ids(old, 'buyer')]).toEqual([['pro'], ['topup']]);
  });
});
