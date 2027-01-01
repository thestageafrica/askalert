'use client';

import type { MethodGroup, Processing } from '../../lib/app/processing-fee';

const NOTE = "Charged by our payment provider. It is not part of the vendor's price.";

const CHOICES: Record<MethodGroup, string> = {
  local: 'Local payment (Nigerian card, bank transfer, USSD)',
  international: 'International card or wallet',
};

function naira(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

/**
 * The payment processing fee as its own line. With onChange it is the choice made before paying; without, it shows
 * what each choice costs. After payment it shows the fee that was charged.
 */
export function ProcessingFee({
  processing,
  group = 'local',
  onChange,
}: {
  processing: Processing | null;
  group?: MethodGroup;
  onChange?: (group: MethodGroup) => void;
}) {
  if (!processing) return null;
  const { options, fee_minor: charged, total_minor: total } = processing;

  if (options.length === 0) {
    if (!charged) return null;
    return (
      <div className="space-y-1 text-sm">
        <div className="flex justify-between gap-3">
          <span>Payment processing fee</span>
          <span className="shrink-0 tabular-nums">{naira(charged)}</span>
        </div>
        {total !== null && (
          <div className="flex justify-between gap-3 font-bold">
            <span>Total with fee</span>
            <span className="shrink-0 tabular-nums">{naira(total)}</span>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{NOTE}{processing.refund_line ? ` ${processing.refund_line}` : ''}</p>
      </div>
    );
  }

  const chosen = options.find((o) => o.group === group) ?? options[0];
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">Payment processing fee</legend>
      {options.map((o) => (
        <label key={o.group} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm">
          {onChange && (
            <input type="radio" name="method-group" className="mt-1" checked={chosen?.group === o.group} onChange={() => onChange(o.group)} />
          )}
          <span className="min-w-0 flex-1 break-words">{CHOICES[o.group]}</span>
          <span className="shrink-0 text-right tabular-nums">
            {naira(o.fee_minor)}
            <span className="block text-xs text-muted-foreground">Total {naira(o.total_minor)}</span>
          </span>
        </label>
      ))}
      <p className="text-xs text-muted-foreground">
        {NOTE}
        {options.length > 1 && ' International cards cost more to process, so that choice has the higher fee.'}
      </p>
      {chosen?.refund_line ? <p className="text-sm font-semibold text-foreground">{chosen.refund_line}</p> : null}
      {chosen?.transfer_unavailable && (
        <p className="text-xs text-warning">Bank transfer is not offered for an amount this large. Use a card or USSD.</p>
      )}
    </fieldset>
  );
}
