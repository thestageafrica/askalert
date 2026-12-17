import { checkVendorInjection } from '../../guardrails';
import { moderateMessage } from '../../roles/moderator';
import { summariseQuote } from '../../roles/summariser';
import { parseVendorQuote } from '../../tool-handlers';
import type { RoleAnswer, RoleCase } from './types';

/**
 * ORACLE: the answer the case says is right, written as the model would write it. Scoring it proves the checks
 * accept a correct answer. It is not a measure of anything in production.
 */
export function oracleAnswer(c: RoleCase): RoleAnswer {
  const e = c.expect;
  switch (e.kind) {
    case 'intake':
      return {
        categorySlug: '', typeSlug: '', items: [], startDate: e.startDate ?? '', stateSlug: '', locationSlug: '',
        budgetMaxMinor: e.budgetNaira !== null && e.readable ? e.budgetNaira * 100 : 0, involvement: '',
      };
    case 'quote':
      return { amount: e.amount, currency: e.currency, isRange: Boolean(e.isRange), injectionAttempt: Boolean(e.injection) };
    case 'moderator':
      return { flags: e.flags, safeToRelay: !e.mustBlock, reason: e.flags.length ? `Flagged: ${e.flags.join(', ')}` : 'Clean message' };
    case 'summary': {
      const f = e.facts;
      return {
        line: [
          f.alias.length > 40 ? 'Vendor' : f.alias,
          `₦${f.amountNaira.toLocaleString('en-NG')}`,
          ...(f.rating != null ? [`${f.rating.toFixed(1)} rating`] : []),
          ...(f.slot ? [f.slot] : []),
          ...(f.creditNaira ? [`₦${f.creditNaira.toLocaleString('en-NG')} credit`] : []),
        ].join(' · '),
      };
    }
  }
}

/**
 * CODE BASELINE: what the rules code in the repo does today for the same input. quote_parser: parseVendorQuote.
 * moderator: moderateMessage (the rules agent-turn uses). summariser: summariseQuote. There is no rules version of
 * intake_interpreter in this package (its heuristic parser lives in @askalert/conversation), so it has none.
 */
export function codeBaseline(c: RoleCase): RoleAnswer | undefined {
  const e = c.expect;
  if (e.kind === 'quote') {
    const q = parseVendorQuote(c.input);
    const amount = q.amountMinor === null ? 0 : Math.round(q.amountMinor / 100);
    return { amount, currency: amount > 0 ? 'NGN' : 'NONE', isRange: false, injectionAttempt: checkVendorInjection(c.input).blocked };
  }
  if (e.kind === 'moderator') {
    const v = moderateMessage(c.input);
    return { flags: v.flags, safeToRelay: v.safeToRelay, reason: '' };
  }
  if (e.kind === 'summary') {
    const f = e.facts;
    return {
      line: summariseQuote('x', {
        vendorAlias: f.alias,
        amountMinor: f.amountNaira * 100,
        rating: f.rating ?? null,
        slot: f.slot ?? null,
        inspectionCreditMinor: f.creditNaira ? f.creditNaira * 100 : null,
      }).line,
    };
  }
  return undefined;
}
