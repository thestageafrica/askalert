'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  createBuyerClaim,
  listBuyerClaims,
  type BuyerClaimRow,
} from '../../lib/app/buyer-remote';
import { EmptyState } from './empty-state';

const KIND_LABELS: Record<BuyerClaimRow['kind'], string> = {
  warranty_fault_returned: 'Fault returned (warranty)',
  dispute: 'Booking dispute',
  no_show: 'Vendor did not arrive',
  quality: 'Work quality issue',
};

const STATUS_LABELS: Record<BuyerClaimRow['status'], string> = {
  open: 'Open',
  under_review: 'Under review',
  resolved: 'Resolved',
  closed: 'Closed',
};

export function ClaimsView() {
  const { user, supabaseConfigured } = useAuth();
  const [items, setItems] = useState<BuyerClaimRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [kind, setKind] = useState<BuyerClaimRow['kind']>('warranty_fault_returned');
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const result = await listBuyerClaims(client);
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

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const client = authClient();
    if (!client || !user) {
      setError('Sign in to open a claim.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const res = await createBuyerClaim(client, user.id, { kind, summary });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setItems((prev) => [res.item, ...prev]);
    setSummary('');
    setShowForm(false);
    setNotice('Claim opened. Our operations team will review it and reply.');
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
            Claims & warranty
          </p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Disputes and warranty</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Report a returning fault or booking issue. Cases stay private while our team reviews them.
          </p>
        </div>
        <Button className="min-h-11" onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Close form' : 'Report an issue'}
        </Button>
      </div>

      {notice ? (
        <p
          role="status"
          className="mt-5 rounded-2xl border border-orange-500/30 bg-orange-500/10 p-4 text-sm font-semibold text-foreground"
        >
          {notice}
        </p>
      ) : null}

      {error ? (
        <p className="mt-5 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {showForm ? (
        <form
          onSubmit={(event) => void onSubmit(event)}
          className="mt-6 space-y-4 rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm"
        >
          <div className="space-y-1.5">
            <label htmlFor="claim-kind" className="text-sm font-semibold text-foreground">
              What happened?
            </label>
            <select
              id="claim-kind"
              value={kind}
              onChange={(event) => setKind(event.target.value as BuyerClaimRow['kind'])}
              className="min-h-11 w-full rounded-2xl border border-border bg-card-muted px-3.5 text-sm text-foreground"
            >
              {(Object.keys(KIND_LABELS) as BuyerClaimRow['kind'][]).map((key) => (
                <option key={key} value={key}>
                  {KIND_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="claim-summary" className="text-sm font-semibold text-foreground">
              Tell us the details
            </label>
            <textarea
              id="claim-summary"
              rows={4}
              maxLength={2000}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder="Explain what went wrong, when the job was done, and what you need fixed."
              className="min-h-28 w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <Button type="submit" className="min-h-11" disabled={submitting}>
            {submitting ? 'Sending…' : 'Submit claim'}
          </Button>
        </form>
      ) : null}

      <div className="mt-6">
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-24 animate-pulse rounded-2xl bg-card-muted" />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title="No open claims"
            description="If a repair fault returns or something goes wrong with a booking, tap Report an issue above."
            action={<Button href="/app/requests/">View requests</Button>}
          />
        ) : (
          <ul className="space-y-3">
            {items.map((claim) => (
              <li
                key={claim.id}
                className="rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-extrabold text-foreground">
                    {KIND_LABELS[claim.kind]}
                  </p>
                  <span className="rounded-full border border-border bg-card-muted px-2.5 py-0.5 text-xs font-bold text-foreground">
                    {STATUS_LABELS[claim.status]}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">
                  {claim.summary}
                </p>
                {claim.resolution_note ? (
                  <p className="mt-3 rounded-xl bg-card-muted px-3 py-2 text-xs text-foreground">
                    <span className="font-bold">Team update:</span> {claim.resolution_note}
                  </p>
                ) : null}
                <p className="mt-3 text-xs text-muted-foreground">
                  Opened{' '}
                  {new Date(claim.created_at).toLocaleDateString('en-NG', { dateStyle: 'medium' })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
