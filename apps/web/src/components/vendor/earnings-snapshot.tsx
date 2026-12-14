'use client';

import { earningTotals } from '../../lib/vendor/earnings-remote';
import { formatKoboNGN } from '../../lib/vendor/format-money';
import { useEarnings } from './use-earnings';

/** The two figures on the vendor Home screen. A dash while loading or if they cannot be read. */
export function EarningsSnapshot() {
  const { rows } = useEarnings();
  const totals = rows ? earningTotals(rows, Date.now()) : null;
  return (
    <div className="mt-3 grid grid-cols-2 gap-3">
      {[
        { label: 'Paid this month', amount: totals?.monthMinor },
        { label: 'Waiting to be paid', amount: totals?.waitingMinor },
      ].map((figure) => (
        <div key={figure.label} className="rounded-xl bg-card-muted px-4 py-3">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{figure.label}</p>
          <p className="mt-1 text-lg font-extrabold tabular-nums text-foreground">
            {figure.amount === undefined ? '—' : formatKoboNGN(figure.amount)}
          </p>
        </div>
      ))}
    </div>
  );
}
