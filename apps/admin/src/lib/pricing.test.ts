import { describe, expect, it } from 'vitest';
import { historyValue, showPrice, typedValue } from './pricing';
import { mayOpenPage } from './roles';
import { can } from './permissions';

describe('admin pricing', () => {
  it('reads naira as kobo and counts as counts', () => {
    expect(typedValue('lead_everyday', '200')).toBe(20000);
    expect(typedValue('buyer_free_requests', '3')).toBe(3);
    expect(typedValue('lead_everyday', '2.5')).toBeNull();
    expect(typedValue('lead_everyday', '-1')).toBeNull();
    expect(showPrice('lead_home_trades', 50000)).toContain('500');
    expect(historyValue('category:tutors', 'everyday')).toBe('Everyday services');
  });
  it('only a super admin changes a price; finance can open the page', () => {
    expect(mayOpenPage('finance', '/pricing')).toBe(true);
    for (const role of ['finance', 'operations', 'support', 'read_only'] as const) {
      expect(can(role, 'admin_save_price')).toBe(false);
      expect(can(role, 'admin_save_category_group')).toBe(false);
    }
  });
});
