import { describe, expect, it } from 'vitest';
import {
  applyArgs,
  decideWebhookApply,
  readFlwVerify,
  verifyUrlFor,
} from '../../../supabase/functions/_shared/flw-verify';

const ok = readFlwVerify({ status: 'successful', amount: 450, currency: 'NGN', tx_ref: 'aa_bk_abc_1', id: 99, flw_ref: 'FLW-1' });

describe('webhook job decision (aa_bk_ and every other tx_ref)', () => {
  it('applies a successful reading for the tx_ref the webhook named', () => {
    const d = decideWebhookApply(ok, 'aa_bk_abc_1');
    expect(d.kind).toBe('apply');
    if (d.kind === 'apply') {
      const args = applyArgs(d.reading, d.txRef, 'evt-1');
      expect(args.p_tx_ref).toBe('aa_bk_abc_1');
      expect(args.p_amount_minor).toBe(45000);
      expect(args.p_currency).toBe('NGN');
      expect(args.p_flw_status).toBe('successful');
    }
  });

  it('retries, and never applies "failed", when Flutterwave gave no reading', () => {
    expect(decideWebhookApply(null, 'aa_bk_abc_1')).toEqual({ kind: 'retry', reason: 'no_reading' });
  });

  it('ignores a reading that belongs to another tx_ref than the webhook named', () => {
    const other = readFlwVerify({ status: 'successful', amount: 450, tx_ref: 'aa_bk_other_9', id: 7 });
    expect(decideWebhookApply(other, 'aa_bk_abc_1')).toEqual({ kind: 'ignore', reason: 'tx_ref_mismatch' });
  });

  it('takes the tx_ref from the reading when the webhook carried only an id', () => {
    const d = decideWebhookApply(ok, '');
    expect(d.kind === 'apply' && d.txRef).toBe('aa_bk_abc_1');
  });

  it('passes a failed reading on, so the server records the failure from a real answer', () => {
    const failed = readFlwVerify({ status: 'failed', amount: 450, tx_ref: 'aa_bk_abc_1', id: 99 });
    expect(decideWebhookApply(failed, 'aa_bk_abc_1').kind).toBe('apply');
  });

  it('verifies by id when there is one, else by our own reference, else not at all', () => {
    expect(verifyUrlFor('99', 'aa_bk_abc_1')).toContain('/transactions/99/verify');
    expect(verifyUrlFor('', 'aa_bk_abc_1')).toContain('verify_by_reference?tx_ref=aa_bk_abc_1');
    expect(verifyUrlFor('', '')).toBeNull();
  });
});
