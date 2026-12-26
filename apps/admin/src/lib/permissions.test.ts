import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACTIONS, askWho, can, type AdminAction } from './permissions';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('admin permissions', () => {
  it('offers money corrections to a super admin only, and says who to ask', () => {
    for (const rpc of ['admin_mark_payment_settled', 'admin_record_chargeback', 'admin_record_provider_fee_returned'] as const) {
      expect(can('super_admin', rpc)).toBe(true);
      expect(can('operations', rpc)).toBe(false);
      expect(askWho(rpc)).toBe('Ask a super admin');
    }
  });

  it('never offers anything to a read-only admin', () => {
    for (const rpc of Object.keys(ACTIONS) as AdminAction[]) expect(can('read_only', rpc), rpc).toBe(false);
  });

  it('gates the three money buttons on the Fees report', () => {
    const source = read('../components/payment-margin.tsx');
    for (const rpc of ['admin_mark_payment_settled', 'admin_record_chargeback', 'admin_record_provider_fee_returned']) {
      expect(source).toContain(`<Gate rpc="${rpc}">`);
    }
  });
});
