import { describe, expect, it } from 'vitest';
import { dollarsToCents, nairaToKobo } from './club';
import { mayOpenPage } from './roles';
import { can } from './permissions';

describe('admin Ivy Club', () => {
  it('reads money as whole kobo and cents', () => {
    expect(nairaToKobo('1,500')).toBe(150000);
    expect(nairaToKobo('15.5')).toBeNull();
    expect(nairaToKobo('')).toBeNull();
    expect(dollarsToCents('6.50')).toBe(650);
    expect(dollarsToCents('-1')).toBeNull();
  });
  it('lets finance open the page and record costs, but not change a price', () => {
    expect(mayOpenPage('finance', '/club')).toBe(true);
    expect(can('finance', 'admin_add_club_cost')).toBe(true);
    expect(can('finance', 'admin_save_club_batch')).toBe(false);
    expect(can('operations', 'admin_set_club_rate')).toBe(false);
  });
});
