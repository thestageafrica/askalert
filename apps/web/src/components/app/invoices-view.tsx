'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, cn } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { listBuyerPayments, type BuyerPaymentRow } from '../../lib/app/buyer-remote';
import { EmptyState } from './empty-state';

// ── Purpose labels (covers legacy + P129D) ──────────────────────────────────

const PURPOSE_LABELS: Record<string, string> = {
  booking: 'Booking payment',
  booking_fee: 'Booking fee',
  change_order: 'Change order',
  credit_topup: 'Credit top-up',
  buyer_starter: 'Starter pass',
  vendor_pro: 'Vendor Pro plan',
  inspection_fee: 'Inspection visit fee',
  inspection_balance: 'Inspection balance',
  service_payment: 'Service payment',
  staged_fee: 'Staged payment fee',
  job_balance: 'Job balance',
  milestone: 'Milestone payment',
  plan: 'Plan',
};

// ── Status config ──────────────────────────────────────────────────────────

type StatusVariant = 'unpaid' | 'processing' | 'paid' | 'failed' | 'expired' | 'cancelled' | 'refunded' | 'partly_refunded';

function getStatusVariant(status: string, lockReason?: string | null): StatusVariant {
  if (status === 'refunded' || lockReason === 'refunded') return 'refunded';
  if (status === 'partially_refunded' || lockReason === 'partly_refunded') return 'partly_refunded';
  if (lockReason === 'booking_closed') return 'cancelled';
  if (status === 'paid') return 'paid';
  if (status === 'processing') return 'processing';
  if (status === 'failed') return 'failed';
  if (status === 'expired') return 'expired';
  if (status === 'cancelled') return 'cancelled';
  return 'unpaid';
}

function StatusChip({ variant }: { variant: StatusVariant }) {
  const cls: Record<StatusVariant, string> = {
    unpaid:     'bg-warning/15 text-warning-foreground border-warning/30',
    processing: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
    paid:       'bg-green-500/15 text-green-700 dark:text-green-400 border-green-500/30',
    failed:     'bg-destructive/10 text-destructive border-destructive/30',
    expired:    'bg-muted text-muted-foreground border-border',
    cancelled:  'bg-muted text-muted-foreground border-border',
    refunded:   'bg-muted text-muted-foreground border-border',
    partly_refunded: 'bg-muted text-muted-foreground border-border',
  };
  const labels: Record<StatusVariant, string> = {
    unpaid: 'Unpaid', processing: 'Processing…', paid: 'Paid on AskAlert',
    failed: 'Failed', expired: 'Expired', cancelled: 'Cancelled',
    refunded: 'Refunded', partly_refunded: 'Partly refunded',
  };
  return (
    <span className={cn(
      'inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold',
      cls[variant],
    )}>
      {labels[variant]}
    </span>
  );
}

// ── Purpose icon ───────────────────────────────────────────────────────────

function PurposeIcon({ purpose }: { purpose: string }) {
  const icon = (() => {
    if (purpose.includes('inspection')) return '🔍';
    if (purpose.includes('starter') || purpose.includes('pro') || purpose === 'plan') return '⭐';
    if (purpose.includes('credit') || purpose.includes('topup')) return '💳';
    if (purpose.includes('booking') || purpose.includes('service')) return '📋';
    if (purpose.includes('change') || purpose.includes('staged')) return '🔄';
    return '📄';
  })();
  return (
    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 text-lg" aria-hidden>
      {icon}
    </div>
  );
}

// ── Invoice row ────────────────────────────────────────────────────────────

function InvoiceRow({ payment }: { payment: BuyerPaymentRow }) {
  const sv = getStatusVariant(payment.status, payment.lock_reason);
  const label = payment.description || PURPOSE_LABELS[payment.purpose] || 'AskAlert payment';
  const date = new Date(payment.paid_at ?? payment.created_at).toLocaleDateString('en-NG', {
    day: 'numeric', month: 'short', year: 'numeric',
  });

  return (
    <li>
      <Link
        href={`/checkout/?id=${encodeURIComponent(payment.id)}`}
        className={cn(
          'group flex items-center gap-3 rounded-[1.5rem] border border-border/60 bg-card px-4 py-4',
          'shadow-sm transition hover:border-orange-500/30 hover:shadow-[0_4px_16px_color-mix(in_srgb,var(--orange-500)_8%,transparent)]',
          'focus-visible:outline-2 focus-visible:outline-orange-500/50',
        )}
      >
        <PurposeIcon purpose={payment.purpose} />

        {/* Centre: title + meta */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-foreground leading-tight">{label}</p>
          {payment.request_ref ? (
            <p className="truncate text-[11px] text-muted-foreground">
              {payment.service_label ? `${payment.service_label} · ` : ''}Request {payment.request_ref}
            </p>
          ) : null}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {payment.pay_number && (
              <span className="font-mono text-[11px] text-orange-text/80">{payment.pay_number}</span>
            )}
            {payment.pay_number && (
              <span className="text-[11px] text-muted-foreground/50">·</span>
            )}
            {payment.receipt_number && sv === 'paid' && (
              <>
                <span className="text-[11px] text-muted-foreground">#{payment.receipt_number}</span>
                <span className="text-[11px] text-muted-foreground/50">·</span>
              </>
            )}
            <span className="text-[11px] text-muted-foreground">{date}</span>
          </div>
        </div>

        {/* Right: amount + status */}
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <p className="text-sm font-extrabold text-foreground tabular-nums">
            {formatNaira(createMoney(payment.paid_total_minor ?? payment.amount_minor))}
          </p>
          {payment.processing_fee_minor ? (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              incl. {formatNaira(createMoney(payment.processing_fee_minor))} processing fee
            </p>
          ) : null}
          <StatusChip variant={sv} />
        </div>

        {/* Chevron */}
        <svg
          width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden
          className="ml-0.5 shrink-0 text-muted-foreground/40 transition group-hover:text-muted-foreground"
        >
          <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Link>
    </li>
  );
}

// ── Main view ──────────────────────────────────────────────────────────────

export function InvoicesView({ mode = 'buyer' }: { mode?: 'buyer' | 'vendor' }) {
  const { user, supabaseConfigured } = useAuth();
  const [items, setItems] = useState<BuyerPaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const result = await listBuyerPayments(client, mode);
    if (result.ok) {
      setItems(result.items);
    } else {
      setError(result.error);
    }
    setLoading(false);
  }, [supabaseConfigured, user, mode]);

  useEffect(() => { void load(); }, [load]);

  const backHref = mode === 'vendor' ? '/vendor/menu/' : '/app/menu/';

  return (
    <div className="mx-auto max-w-2xl px-4 pb-10 pt-2 md:px-0">
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs font-bold uppercase tracking-widest text-orange-text">Billing</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          Invoices &amp; receipts
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Every Naira payment you&apos;ve made {mode === 'vendor' ? 'for your business' : 'as a buyer'} on AskAlert, with its invoice and receipt.
          Tap any row to view details or pay.
        </p>
      </div>

      {/* Error */}
      {error ? (
        <div className="mb-5 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {/* List */}
      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[72px] animate-pulse rounded-[1.5rem] bg-card-muted" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No invoices yet"
          description="Your invoices and receipts will appear here once you make a payment on AskAlert."
          action={
            <Button href={mode === 'vendor' ? '/vendor/plan/' : '/app/requests/'}>
              {mode === 'vendor' ? 'View plan' : 'View requests'}
            </Button>
          }
        />
      ) : (
        <>
          {/* Counts */}
          <p className="mb-3 text-xs text-muted-foreground">
            {items.length} invoice{items.length !== 1 ? 's' : ''}
            {items.filter((x) => getStatusVariant(x.status) === 'unpaid').length > 0 ? (
              <span className="ml-1.5 font-semibold text-warning">
                · {items.filter((x) => getStatusVariant(x.status) === 'unpaid').length} unpaid
              </span>
            ) : null}
          </p>

          <ul className="space-y-2.5">
            {items.map((p) => <InvoiceRow key={p.id} payment={p} />)}
          </ul>
        </>
      )}

      {/* Back link */}
      <div className="mt-8 text-center">
        <Link
          href={backHref}
          className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          Back to menu
        </Link>
      </div>
    </div>
  );
}
