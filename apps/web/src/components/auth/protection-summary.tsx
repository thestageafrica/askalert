import Link from 'next/link';
import { Skeleton } from '@askalert/ui';
import type { Check } from '../../lib/auth/second-step-ui';
import { TickGlyph } from './security-icons';

export function ProtectionSummary({ checks }: { checks: Check[] }) {
  const twoFactorOff = checks.some((check) => check.key === 'two-factor' && check.done === false);
  return (
    <section aria-labelledby="protection-title" className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
      <h2 id="protection-title" className="text-sm font-bold text-foreground">Your account protection</h2>
      {twoFactorOff ? (
        <p className="rounded-xl border border-notice-danger-border bg-notice-danger px-3 py-2 text-sm text-notice-danger-text">
          Two-factor authentication is off.{' '}
          <Link href="#two-factor" className="font-semibold underline underline-offset-2">
            Set it up now.
          </Link>
        </p>
      ) : null}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {checks.map((check) => (
          <li key={check.key} className="flex min-h-6 items-center gap-2 text-sm text-foreground">
            {check.done === null ? (
              <Skeleton className="size-5 rounded-full" />
            ) : check.done ? (
              <span className="flex size-5 items-center justify-center rounded-full bg-success/15"><TickGlyph className="size-3.5" /></span>
            ) : (
              <span aria-hidden className="size-5 rounded-full border-2 border-dashed border-muted-foreground" />
            )}
            <span>{check.label}</span>
            <span className="sr-only">{check.done === null ? ': checking' : check.done ? ': done' : ': to do'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
