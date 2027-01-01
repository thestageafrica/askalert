import { formatNaira } from '@askalert/payments/browser';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

/** On the receipt of a plan that was refunded. */
export function PlanRefundNote({ refund }: { refund: { amount_minor: number; words?: string; sent: boolean; at: string } }) {
  const amount = refund.words ?? formatNaira({ amountKobo: refund.amount_minor, currency: 'NGN' });
  return (
    <p className="mt-2 rounded-xl border border-border bg-muted/30 p-3 text-sm text-foreground" role="status">
      {refund.sent
        ? `Refund: ${amount} was sent back to the way you paid on ${day(refund.at)}.`
        : `Refund: ${amount} is on its way back to the way you paid. It was approved on ${day(refund.at)}.`}
      {' '}This plan has ended.
    </p>
  );
}
