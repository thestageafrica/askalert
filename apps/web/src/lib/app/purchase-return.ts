/** Coming back from the payment provider after buying credit or a plan: what to show and where to go next. */
import { checkPaymentReturn, type ReturnDeps } from './payment-return-check';

const PURCHASES = ['credit_topup', 'buyer_starter', 'vendor_pro', 'plan'];
/** About twenty seconds of looking before we say it is still confirming. */
export const PURCHASE_POLLS = 7;

export const isPurchase = (purpose: string | null | undefined) => PURCHASES.includes(purpose ?? '');

/** The wallet the purchase is for, from the payment row: the invoice's own audience says buyer for a vendor top-up. */
export function purchaseMode(purpose: string, paymentMode: string | null | undefined): 'buyer' | 'vendor' {
  return purpose === 'vendor_pro' || paymentMode === 'vendor' ? 'vendor' : 'buyer';
}

export function purchaseBack(purpose: string, mode: 'buyer' | 'vendor'): { href: string; label: string } {
  const root = mode === 'vendor' ? '/vendor' : '/app';
  return purpose === 'credit_topup' ? { href: `${root}/credits/`, label: 'Go to Credits' } : { href: `${root}/plan/`, label: 'Go to your plan' };
}

export type PurchaseState = 'received' | 'slow' | 'failed' | 'cancelled';

/** The provider's status word is only a hint: a paid row always wins over it. */
export async function checkPurchase(deps: ReturnDeps, input: { paymentId: string; txRef?: string; urlStatus?: string }): Promise<PurchaseState> {
  const gaveUp = input.urlStatus === 'cancelled' ? 'cancelled' : input.urlStatus === 'failed' ? 'failed' : null;
  const result = await checkPaymentReturn(deps, { paymentId: input.paymentId, txRefHint: input.txRef, maxPolls: gaveUp ? 1 : PURCHASE_POLLS });
  if (result.status === 'paid') return 'received';
  if (result.status === 'failed') return 'failed';
  return gaveUp ?? 'slow';
}
