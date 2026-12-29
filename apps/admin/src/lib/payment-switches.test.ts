import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingWords } from './release-queue';
import { PARTS_SWITCH, TRANSFER_SWITCH } from './wording/payment-switches';

const source = (name: string) => readFileSync(join(__dirname, '..', 'components', name), 'utf8');

describe('bank transfers to vendors and paying in parts are two switches', () => {
  it('the payments page names the transfer switch for what it does, and points to the other one', () => {
    const page = source('payments/payments-console.tsx');
    expect(page).toContain("{ key: 'strategyEnabled', ...TRANSFER_SWITCH }");
    expect(page).toContain('PARTS_SWITCH.elsewhere');
    expect(page).not.toContain('Staged strategies');
    expect(TRANSFER_SWITCH.help).toContain('It does not change how buyers pay.');
  });
  it('the wording card shows the real state of paying in parts, not of the transfers', () => {
    const card = source('staged-wording-panel.tsx');
    expect(card).toContain('line(`${PARTS_SWITCH.label} (${PARTS_SWITCH.link})`, yesNo(partsOn))');
    expect(card).toContain("'admin_get_staged_payout'");
    expect(PARTS_SWITCH.link).toBe('Settings, Features');
  });
  it('the payout page uses the same name when transfers are off', () => {
    expect(missingWords(['transfer_switch'])[0]).toContain(TRANSFER_SWITCH.label);
  });
});
