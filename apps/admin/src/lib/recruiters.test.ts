import { expect, it } from 'vitest';
import { booksCsv, rewardProblem } from './recruiters';

it('writes one line a month for the accountant, with the tax apart', () => {
  expect(booksCsv([{ month: '2027-01', rewards: 2, gross_minor: 1000000, tax_minor: 50000, net_minor: 950000 }]).split('\r\n')[1]).toBe('2027-01,2,10000.00,500.00,9500.00');
});
it('explains the two-person rule', () => {
  expect(rewardProblem('own_request')).toContain('Another person');
  expect(rewardProblem('nothing known')).toBeNull();
});
