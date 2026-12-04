'use client';

import { useCallback, useEffect, useState } from 'react';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { listBuyerPayments, type BuyerPaymentRow } from '../../lib/app/buyer-remote';
import { EmptyState } from './empty-state';

const PURPOSE_LABELS: Record<string, string> = {
  booking: 'Booking payment',
  inspection_fee: 'Inspection visit fee',
  job_balance: 'Job balance',
  milestone: 'Milestone payment',
  plan: 'Plan or credits',
};

const STATUS_LABELS: Record<string, string> = {
  paid: 'Paid on AskAlert',
  pending: 'Pending',
  failed: 'Failed',
  refunded: 'Refunded',
};

export function InvoicesView() {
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
    const result = await listBuyerPayments(client);
    if (result.ok) {
      setItems(result.items);
    } else {
      setError(result.error);
    }
    setLoading(false);
  }, [supabaseConfigured, user]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Billing</p>
      <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Invoices and receipts</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Every Naira payment made on AskAlert appears here with its receipt number.
      </p>

      {error ? (
        <div className="mt-5 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
          {error}
        </div>
      ) : null}

      <div className="mt-6">
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-24 animate-pulse rounded-2xl bg-card-muted" />
            <div className="h-24 animate-pulse rounded-2xl bg-card-muted" />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title="No receipts yet"
            description="When you pay for a booking or inspection visit, your receipt will show up here."
            action={<Button href="/app/requests/">View requests</Button>}
          />
        ) : (
          <ul className="space-y-3">
            {items.map((payment) => (
              <li
                key={payment.id}
                className="flex flex-col gap-3 rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-foreground">
                    {payment.description || PURPOSE_LABELS[payment.purpose] || 'AskAlert payment'}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {payment.receipt_number ? `Receipt ${payment.receipt_number} · ` : ''}
                    {new Date(payment.paid_at ?? payment.created_at).toLocaleDateString('en-NG', {
                      dateStyle: 'medium',
                    })}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                  <p className="text-base font-extrabold text-foreground">
                    {formatNaira(createMoney(payment.amount_minor))}
                  </p>
                  <span className="rounded-full border border-border bg-card-muted px-2.5 py-0.5 text-xs font-bold text-foreground">
                    {STATUS_LABELS[payment.status] ?? payment.status}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
