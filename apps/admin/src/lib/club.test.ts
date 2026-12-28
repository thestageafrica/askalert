import { describe, expect, it } from 'vitest';
import { clubCsv, clubError, dollarsToCents, moved, nairaToKobo } from './club';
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
    expect([can('operations', 'admin_save_club_product'), can('support', 'admin_save_club_product')]).toEqual([true, false]);
    expect([can('super_admin', 'admin_save_club_price_claim'), can('operations', 'admin_save_club_price_claim')]).toEqual([true, false]);
    expect(can('operations', 'admin_set_club_rate')).toBe(false);
  });
  it('reorders pictures and keeps the list when the move is not possible', () => {
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moved(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });
  it('exports only the columns the server sent, and cannot start a formula', () => {
    const csv = clubCsv('orders', [{ id: 'o1', product: '=1+1', units: 2, status: 'paid', ordered_at: '2026-12-01' }]);
    expect(csv.split('\r\n')[0]).toBe('"Order","Product","Units","Status","Ordered"');
    expect(csv).toContain("\"'=1+1\"");
    expect(clubCsv('orders', [{ id: 'o1', total_minor: 150000, phone: '0800' }])).not.toMatch(/0800|phone/);
  });
  it('turns server codes into plain words', () => {
    expect(clubError('wording_refused')).toMatch(/not allowed/);
    expect(clubError('something else')).toMatch(/did not work/);
  });
});
