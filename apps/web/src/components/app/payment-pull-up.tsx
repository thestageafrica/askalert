'use client';

import { type ReactNode } from 'react';
import { TWO_PART_COPY } from '@askalert/core';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, Sheet } from '@askalert/ui';
import { modeBadge } from '../../lib/app/payment-mode';
import type { PaymentCheck } from '../../lib/app/payout-parts';

/**
 * What the checkout sheet looks like, at every step. CheckoutFlow decides the step and draws this once, so moving on changes
 * what is inside the sheet and never opens another. It shows only what the buyer pays: never the commission or the vendor's share.
 */
export function PaymentPullUp({
  open,
  onOpenChange,
  title = 'Checkout',
  onBack,
  overlay,
  lines = null,
  footer = null,
  heading,
  subheading,
  amountMinor,
  sandbox,
  busy = false,
  error = null,
  confirmLabel = 'Continue to invoice',
  disabled = false,
  check = null,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The name of the step. */
  title?: string;
  /** To the step before. */
  onBack?: () => void;
  overlay?: ReactNode;
  /** The invoice's own lines, in place of the short list. */
  lines?: ReactNode;
  /** Under the button. */
  footer?: ReactNode;
  heading: string;
  subheading?: string | null;
  amountMinor: number | null;
  sandbox: boolean | null;
  busy?: boolean;
  error?: string | null;
  confirmLabel?: string;
  /** The button waits, for example until the figures for the buyer's choice have arrived. */
  disabled?: boolean;
  /** The lines behind the total, when the invoice does not exist yet. */
  check?: Pick<PaymentCheck, 'price_minor' | 'vat_minor' | 'processing_fee_minor' | 'split' | 'processing_refund_line'> | null;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  const badge = modeBadge(sandbox);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={title} overlay={overlay} className="sm:max-w-3xl">
      {onBack ? (
        <button type="button" onClick={onBack} disabled={busy} className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-foreground disabled:opacity-40">
          <span aria-hidden>←</span> Back
        </button>
      ) : null}
      <div className="mx-auto w-full max-w-3xl space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
        <div className="space-y-5">
          <div className="rounded-2xl bg-navy-950 p-4 text-surface lg:p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-orange-400">{heading}</p>
            {amountMinor != null ? (
              <p className="mt-1 text-2xl font-extrabold tracking-tight">{formatNaira(createMoney(amountMinor))}</p>
            ) : null}
            {subheading ? <p className="mt-1 text-sm text-surface/70">{subheading}</p> : null}
          </div>

          {badge ? (
            <p className="inline-flex rounded-full bg-orange-500 px-3 py-1 text-xs font-extrabold text-navy-950">{badge}</p>
          ) : null}

          {/* Said once, on the first step. */}
          {onBack ? null : (
            <div className="rounded-2xl border border-border bg-card p-4 text-sm">
              <p className="font-bold text-foreground">How payment works</p>
              <p className="mt-2 text-muted-foreground">
                You pay the full amount now. The booking only moves forward after the payment is checked on our server.
              </p>
            </div>
          )}
          {children}
        </div>

        <div className="space-y-4 rounded-2xl border border-border bg-card p-4 lg:p-5">
          <h3 className="text-sm font-bold text-foreground">Breakdown</h3>
          {lines ?? <dl className="space-y-2 text-sm">
            {check
              ? ([['Price', check.price_minor], ['VAT', check.vat_minor], [TWO_PART_COPY.fee, (check.split?.fee_minor ?? 0) + (check.split?.fee_vat_minor ?? 0)], ['Payment processing fee', check.processing_fee_minor]] as const)
                  .filter(([label, minor]) => label === 'Price' || minor > 0)
                  .map(([label, minor]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">
                        {label}
                        {label === TWO_PART_COPY.fee && check.split?.fee_vat_minor ? ` (includes ${formatNaira(createMoney(check.split.fee_vat_minor))} VAT)` : ''}
                      </dt>
                      <dd className="tabular-nums">{formatNaira(createMoney(minor))}</dd>
                    </div>
                  ))
              : null}
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Total</dt>
              <dd className="font-semibold">{amountMinor != null ? formatNaira(createMoney(amountMinor)) : '…'}</dd>
            </div>
          </dl>}
          {!lines && check?.processing_refund_line ? <p className="text-sm font-semibold text-foreground">{check.processing_refund_line}</p> : null}
          {/* Next to the button, so the reason is on the screen when a tap did not work. */}
          {error ? (
            <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-foreground">
              {error}
            </p>
          ) : null}
          <Button className="mt-4 w-full min-h-11" loading={busy} disabled={disabled || busy} onClick={onConfirm}>
            {busy ? 'Please wait…' : confirmLabel}
          </Button>
          {footer}
          <p className="text-xs text-muted-foreground">
            Refreshing the page will not charge you twice. Pending payments can be retried.
          </p>
        </div>
      </div>
    </Sheet>
  );
}
