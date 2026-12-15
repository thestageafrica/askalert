import { cn } from '@askalert/ui';
import { formatKoboNGN } from '../../../lib/vendor/format-money';
import type { monthlyBars } from '../../../lib/vendor/earnings-view';

type Bars = ReturnType<typeof monthlyBars>;

/** Six months of earnings. Paid is solid, still to come is lighter; both are listed in a table for screen readers. */
export function EarningsChart({ bars }: { bars: Bars }) {
  const max = Math.max(1, ...bars.map((b) => b.paidMinor + b.waitingMinor));
  const empty = bars.every((b) => b.paidMinor + b.waitingMinor === 0);
  const summary = bars
    .map((b) => `${b.label}: ${formatKoboNGN(b.paidMinor)} paid, ${formatKoboNGN(b.waitingMinor)} to come`)
    .join('. ');
  return (
    <section aria-labelledby="chart-title" className="rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="chart-title" className="text-sm font-extrabold text-foreground">
          Last 6 months
        </h2>
        <ul className="flex gap-4 text-xs text-muted-foreground" aria-hidden>
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-orange-500" /> Paid
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-orange-500/30 ring-1 ring-inset ring-orange-500/60" /> To come
          </li>
        </ul>
      </div>
      {empty ? (
        <p className="mt-4 rounded-xl bg-card-muted px-4 py-8 text-center text-sm text-muted-foreground">
          Your earnings will chart here once a job is paid for.
        </p>
      ) : (
        <>
          <div role="img" aria-label={summary} className="mt-4 grid h-40 grid-cols-6 items-end gap-2 sm:gap-4">
            {bars.map((bar, index) => {
              const total = bar.paidMinor + bar.waitingMinor;
              const last = index === bars.length - 1;
              return (
                <div key={bar.key} className="flex h-full min-w-0 flex-col justify-end" title={`${bar.label}: ${formatKoboNGN(total)}`}>
                  <span className={cn('mb-1 truncate text-center text-[10px] font-bold tabular-nums', last ? 'text-foreground' : 'text-muted-foreground')}>
                    {total > 0 ? formatKoboNGN(total).replace('.00', '') : ''}
                  </span>
                  <div className="flex w-full flex-col justify-end overflow-hidden rounded-t-lg" style={{ height: `${Math.max(total > 0 ? 6 : 0, (total / max) * 100)}%` }}>
                    <span className="block w-full bg-orange-500/30 ring-1 ring-inset ring-orange-500/60" style={{ flexGrow: bar.waitingMinor }} />
                    <span className="block w-full bg-orange-500" style={{ flexGrow: bar.paidMinor }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 grid grid-cols-6 gap-2 border-t border-border/60 pt-2 sm:gap-4" aria-hidden>
            {bars.map((bar, index) => (
              <span key={bar.key} className={cn('text-center text-[11px] font-bold', index === bars.length - 1 ? 'text-foreground' : 'text-muted-foreground')}>
                {bar.label}
              </span>
            ))}
          </div>
          <table className="sr-only">
            <caption>Earnings by month</caption>
            <thead>
              <tr>
                <th>Month</th>
                <th>Paid</th>
                <th>To come</th>
              </tr>
            </thead>
            <tbody>
              {bars.map((b) => (
                <tr key={b.key}>
                  <td>{b.label}</td>
                  <td>{formatKoboNGN(b.paidMinor)}</td>
                  <td>{formatKoboNGN(b.waitingMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
