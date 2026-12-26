import { describe, expect, it } from 'vitest';
import { loadSection, loadingSections } from './payment-load';
import { paymentSections } from './payment-page';

const ID = '11111111-2222-4333-8444-555555555555';

describe('payment page sections', () => {
  it('starts with every section loading', () => {
    expect(Object.keys(loadingSections())).toEqual(paymentSections.map((s) => s.name));
  });

  it('calls only the function for the section asked for, so a retry repeats that one', async () => {
    const called: string[] = [];
    const state = await loadSection(
      async (fn) => {
        called.push(fn);
        return { data: { payouts: [] }, error: null };
      },
      'payouts',
      ID,
    );
    expect(called).toEqual(['admin_payment_payouts']);
    expect(state).toEqual({ status: 'ready', data: { payouts: [] } });
  });

  it('logs the function, time and code only when a section fails', async () => {
    const lines: string[] = [];
    const state = await loadSection(
      async () => ({ data: null, error: { code: '57014', message: `timeout for ${ID}` } }),
      'money',
      ID,
      (line) => lines.push(line),
    );
    expect(state.status).toBe('failed');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^admin_payment_money failed after \d+ ms: 57014$/);
  });

  it('fails a section with an unexpected shape or a lost connection, and reports a missing payment', async () => {
    const quiet = () => undefined;
    expect((await loadSection(async () => ({ data: { nope: 1 }, error: null }), 'refunds', ID, quiet)).status).toBe('failed');
    expect((await loadSection(() => Promise.reject(new Error('down')), 'refunds', ID, quiet)).status).toBe('failed');
    expect((await loadSection(async () => ({ data: null, error: null }), 'summary', ID, quiet)).status).toBe('missing');
  });
});
