'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { statusLabel } from '../../lib/status-tone';
import { paymentHref } from '../../lib/payment-links';
import { linksSchema, type PaymentRow } from '../../lib/payment-page';
import { Panel } from '../admin-ui';

export type PaymentLinkKind = 'request' | 'booking' | 'user' | 'vendor' | 'payout' | 'recent_visit_fees';

/** Payments behind the records on a screen, keyed by the record's id. Null while loading or if it failed. */
export function usePaymentLinks(kind: PaymentLinkKind, ids: ReadonlyArray<string>): Record<string, PaymentRow[]> | null {
  const [links, setLinks] = useState<Record<string, PaymentRow[]> | null>(null);
  const key = ids.join(',');
  useEffect(() => {
    const sb = adminBrowserClient();
    if (!sb || (!key && kind !== 'recent_visit_fees')) return;
    void adminRpc(sb, 'admin_payment_links', { p_kind: kind, p_ids: key ? key.split(',') : [] }).then(({ data, error }) => {
      const parsed = linksSchema.safeParse(data);
      setLinks(!error && parsed.success ? parsed.data : null);
    });
  }, [kind, key]);
  return links;
}

/** One amount, linking to its payment. */
export function PaymentLink({ row }: { row: PaymentRow }) {
  return (
    <Link href={paymentHref(row.id)} className="relative z-10 inline-flex min-h-11 items-center text-xs font-bold underline">
      {formatNairaFromKobo(row.total_minor)} · {statusLabel(row.purpose)} · {statusLabel(row.status)} · {row.reference}
    </Link>
  );
}

/** A "Payments" panel for a request, booking, buyer or vendor, or the latest visit fees. */
export function PaymentsList({ kind, id, title = 'Payments' }: { kind: PaymentLinkKind; id?: string; title?: string }) {
  const links = usePaymentLinks(kind, id ? [id] : []);
  const rows = links?.[id ?? 'recent'] ?? [];
  return (
    <Panel id="payment-links" title={title}>
      {links === null ? (
        <p className="text-sm text-muted-foreground">Loading payments…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments.</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((row) => (
            <li key={row.id}>
              <PaymentLink row={row} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
