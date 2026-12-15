import { describe, expect, it } from 'vitest';
import {
  BANK_PENDING_KIND,
  handleBankButton,
  handleBankText,
  parseBankMessage,
  redactAccountNumbers,
  wantsToAddBank,
  type BankInboundDeps,
  type BankResolveResult,
} from './bank-inbound';

const USER = 'u1';
const ID = 'i1';
const CHECK = '11111111-1111-4111-8111-111111111111';

function makeDeps(resolve: BankResolveResult = { status: 'ok', checkId: CHECK, accountName: 'ADA OKAFOR', bankName: 'GTBank', last4: '6789', match: 'match' }) {
  let pending: { kind: string; payload: Record<string, unknown> } | null = null;
  const calls: string[] = [];
  const deps: BankInboundDeps = {
    siteUrl: 'https://x.test',
    getPending: async () => pending,
    setPending: async (_i, kind, payload) => {
      pending = { kind, payload };
    },
    clearPending: async () => {
      pending = null;
    },
    isVendor: async () => true,
    resolve: async (input) => {
      calls.push(`resolve:${input.bankText}`);
      return resolve;
    },
    answer: async ({ yes }) => ({ status: yes ? 'confirmed' : 'discarded', changed: false }),
    describeApproved: async () => ({ bankName: 'Access Bank', last4: '0004' }),
    finish: async ({ accountNumber }) => {
      calls.push('finish:' + accountNumber.slice(-4));
      return accountNumber.endsWith('0004') ? { status: 'confirmed', changed: false } : { status: 'number_changed' };
    },
  };
  return { deps, calls, pending: () => pending };
}

describe('bank account on WhatsApp', () => {
  it('knows when a vendor wants to add a bank', () => {
    expect(wantsToAddBank('add bank')).toBe(true);
    expect(wantsToAddBank('Change my bank account')).toBe(true);
    expect(wantsToAddBank('bank details')).toBe(true);
    expect(wantsToAddBank('my plumbing quote')).toBe(false);
  });

  it('reads the bank and number and refuses messages with no or two numbers', () => {
    expect(parseBankMessage('GTBank 0123456789')).toEqual({ bankText: 'GTBank', accountNumber: '0123456789' });
    expect(parseBankMessage('0123456789 zenith bank')).toEqual({ bankText: 'zenith bank', accountNumber: '0123456789' });
    expect(parseBankMessage('GTBank')).toBeNull();
    expect(parseBankMessage('0123456789')).toBeNull();
    expect(parseBankMessage('GTBank 0123456789 0987654321')).toBeNull();
    expect(parseBankMessage('GTBank 01234567890')).toBeNull();
  });

  it('removes account numbers from text that is saved', () => {
    expect(redactAccountNumbers('GTBank 0123456789')).toEqual({ text: 'GTBank [account number]', redacted: true });
    expect(redactAccountNumbers('I need 3 plumbers').redacted).toBe(false);
  });

  it('asks, resolves, then shows only the name and the last four digits with Yes and No', async () => {
    const t = makeDeps();
    const first = await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'add bank' });
    expect(first?.[0]).toMatchObject({ kind: 'list' });
    expect(t.pending()?.kind).toBe(BANK_PENDING_KIND);

    const second = await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'GTBank 0123456789' });
    const card = second?.[0];
    expect(card?.kind).toBe('buttons');
    if (card?.kind === 'buttons') {
      expect(card.body).toContain('Is this your account: ADA OKAFOR?');
      expect(card.body).toContain('ending 6789');
      expect(card.body).not.toContain('0123456789');
      expect(card.buttons.map((b) => b.id)).toEqual([`bank:yes:${CHECK}`, `bank:no:${CHECK}`]);
    }
    expect(t.pending()).toBeNull();
  });

  it('a different name offers review, not a plain yes', async () => {
    const t = makeDeps({ status: 'ok', checkId: CHECK, accountName: 'SOMEONE ELSE', bankName: 'GTBank', last4: '6789', match: 'review' });
    await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'add bank' });
    const out = await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'GTBank 0123456789' });
    const card = out?.[0];
    expect(card?.kind === 'buttons' && card.buttons[0]?.title).toBe('Send for review');
  });

  it('stops after three unreadable tries and points to the app', async () => {
    const t = makeDeps();
    await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'add bank' });
    await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'hello' });
    await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'hello' });
    const last = await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'hello' });
    expect(last?.[0]).toMatchObject({ kind: 'text' });
    expect(t.pending()).toBeNull();
  });

  it('ignores other text when no bank question is waiting', async () => {
    const t = makeDeps();
    expect(await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'GTBank 0123456789' })).toBeNull();
    expect(t.calls).toHaveLength(0);
  });

  it('answers the buttons and ignores others', async () => {
    const t = makeDeps();
    const yes = await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: `bank:yes:${CHECK}` });
    expect(yes?.[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('Saved') });
    const no = await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: `bank:no:${CHECK}` });
    expect(no?.[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('Nothing was saved') });
    expect(await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: 'lead:quote' })).toBeNull();
    expect(await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: 'bank:yes:not-a-uuid' })).toBeNull();
  });

  it('offers a bank list, remembers the bank, then only the account number is typed', async () => {
    const t = makeDeps();
    const list = await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'add bank' });
    const first = list?.[0];
    expect(first?.kind).toBe('list');
    if (first?.kind === 'list') {
      expect(first.rows.length).toBeLessThanOrEqual(10);
      expect(first.rows.at(-1)?.id).toBe('bank:pick:other');
      expect(first.rows.every((r) => r.title.length <= 24)).toBe(true);
    }
    const picked = await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: 'bank:pick:opay' });
    expect(picked?.[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('OPay') });
    expect(t.pending()?.payload).toMatchObject({ bankText: 'OPay' });

    const card = await handleBankText(t.deps, { userId: USER, identityId: ID, text: '7013668890' });
    expect(card?.[0]?.kind).toBe('buttons');
    expect(t.calls[0]).toBe('resolve:OPay');
  });

  it('Other bank asks for the name and number together', async () => {
    const t = makeDeps();
    await handleBankText(t.deps, { userId: USER, identityId: ID, text: 'add bank' });
    const r = await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: 'bank:pick:other' });
    expect(r?.[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('bank name') });
  });

  it('finishes an approved account on WhatsApp: tap, then only the number', async () => {
    const t = makeDeps();
    const ask = await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: `bank:finish:${CHECK}` });
    expect(ask?.[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('ending 0004') });
    expect(t.pending()?.payload).toMatchObject({ finishCheck: CHECK });
    const ok = await handleBankText(t.deps, { userId: USER, identityId: ID, text: '0690000004' });
    expect(ok?.[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('Saved') });
    expect(t.calls).toContain('finish:0004');
    expect(t.pending()).toBeNull();
  });

  it('a different number cannot finish an approved account', async () => {
    const t = makeDeps();
    await handleBankButton(t.deps, { userId: USER, identityId: ID, replyId: `bank:finish:${CHECK}` });
    const bad = await handleBankText(t.deps, { userId: USER, identityId: ID, text: '0690000009' });
    expect(bad?.[0]).toMatchObject({ kind: 'text', body: expect.stringContaining('not the account that was approved') });
  });
});
