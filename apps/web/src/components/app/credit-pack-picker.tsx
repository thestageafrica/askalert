'use client';

import { formatNaira } from '@askalert/payments/browser';
import type { CreditPack } from '../../lib/app/credit-packs';

const money = (amountKobo: number) => formatNaira({ amountKobo, currency: 'NGN' });

export function CreditPackPicker({ packs, chosen, vatAdded, onChoose }: { packs: CreditPack[]; chosen: string | null; vatAdded: boolean; onChoose: (id: string) => void }) {
  return (
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="mb-2 text-sm font-bold text-foreground">Choose an amount</legend>
      {packs.map((pack) => (
        <label
          key={pack.id}
          className={`flex min-h-24 cursor-pointer flex-col justify-center gap-1 rounded-2xl border-2 p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${pack.id === chosen ? 'border-orange-500 bg-orange-500/10' : 'border-border bg-card'}`}
        >
          <input type="radio" name="credit-pack" className="sr-only" checked={pack.id === chosen} onChange={() => onChoose(pack.id)} />
          <span className="text-xl font-extrabold text-foreground">
            {money(pack.price_minor)}
            {vatAdded ? <span className="text-xs font-semibold text-muted-foreground"> + VAT</span> : null}
          </span>
          <span className="text-xs text-muted-foreground">{money(pack.credits_minor)} of credit</span>
          {pack.popular ? <span className="text-xs font-bold text-orange-text">Most popular</span> : null}
        </label>
      ))}
    </fieldset>
  );
}
