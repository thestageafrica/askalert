import type { ReactNode } from 'react';
import { CheckIcon, ClockIcon, PlusIcon } from '../support/icons';

export type BankCardStatus = 'confirmed' | 'paused' | 'review' | 'preview' | 'empty';

type Props = {
  status: BankCardStatus;
  bankName?: string | null;
  /** Only the last four digits are ever passed in. */
  last4?: string | null;
  holderName?: string | null;
  className?: string;
};

const BADGE: Record<Exclude<BankCardStatus, 'empty'>, { label: string; icon: ReactNode; tone: string }> = {
  confirmed: { label: 'Confirmed', icon: <CheckIcon size={13} />, tone: 'bg-success/25 text-surface' },
  paused: { label: 'Paused', icon: <ClockIcon size={13} />, tone: 'bg-warning/30 text-surface' },
  review: { label: 'Under review', icon: <ClockIcon size={13} />, tone: 'bg-warning/30 text-surface' },
  preview: { label: 'Not saved yet', icon: <ClockIcon size={13} />, tone: 'bg-surface/15 text-surface' },
};

/** A contactless mark, drawn here so the card needs no image. */
function Contactless() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden className="text-surface/70">
      <path d="M8.5 8.5a5 5 0 0 1 0 7M12 6a8.5 8.5 0 0 1 0 12M15.5 3.5a12 12 0 0 1 0 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The payout account drawn like a bank card. Bank name, masked number, account name.
 * It never receives or shows a full account number.
 */
export function BankAccountCard({ status, bankName, last4, holderName, className = '' }: Props) {
  if (status === 'empty') {
    return (
      <div
        className={`flex aspect-[1.586/1] w-full flex-col items-center justify-center gap-2 rounded-[1.5rem] border-2 border-dashed border-border bg-card-muted p-5 text-center ${className}`}
      >
        <span className="flex size-11 items-center justify-center rounded-full bg-card text-orange-text shadow-sm">
          <PlusIcon size={22} />
        </span>
        <p className="text-sm font-extrabold text-foreground">No bank account yet</p>
        <p className="max-w-[16rem] text-xs text-muted-foreground">Add one so we know where to send what you earn.</p>
      </div>
    );
  }

  const badge = BADGE[status];
  const tail = last4 && /^[0-9]{4}$/.test(last4) ? last4 : '••••';
  const label = [
    bankName || 'Bank account',
    `account ending ${tail}`,
    holderName ? `in the name of ${holderName}` : null,
    badge.label,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div
      role="group"
      aria-label={label}
      className={`relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[1.5rem] border border-surface/10 bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 p-5 text-surface shadow-[0_18px_40px_color-mix(in_srgb,var(--navy-950)_30%,transparent)] ${className}`}
    >
      <div className="pointer-events-none absolute -right-14 -top-16 size-56 rounded-full bg-[radial-gradient(circle,_var(--glow-orange-strong),_transparent_70%)]" aria-hidden />
      <div className="pointer-events-none absolute -bottom-24 -left-10 size-56 rounded-full border border-surface/5" aria-hidden />
      <div className="pointer-events-none absolute -bottom-16 -left-4 size-44 rounded-full border border-surface/5" aria-hidden />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-surface/60">Payout account</p>
          <p className="mt-0.5 truncate text-base font-extrabold sm:text-lg">{bankName || 'Bank account'}</p>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${badge.tone}`}>
          {badge.icon}
          {badge.label}
        </span>
      </div>

      <div className="relative flex items-center gap-3">
        <span className="h-8 w-11 rounded-md bg-gradient-to-br from-warning/90 to-orange-400/80 shadow-inner" aria-hidden />
        <Contactless />
      </div>

      <div className="relative">
        <p className="font-mono text-lg font-bold tabular-nums tracking-[0.18em] sm:text-xl" aria-hidden>
          •••• •• {tail}
        </p>
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-surface/55">Account name</p>
            <p className="truncate text-sm font-bold uppercase tracking-wide">{holderName || 'Your name on the account'}</p>
          </div>
          <p className="shrink-0 text-xs font-extrabold tracking-widest text-orange-400">NGN</p>
        </div>
      </div>
    </div>
  );
}
