'use client';

import { RecordCode } from '../record-code';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { adminRpc } from '../../lib/admin-rpc';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { useAdminStore } from '../../lib/admin-store';
import { formatWhen } from '../../lib/request-admin';
import { KeyFacts, Panel, StatusBadge } from '../admin-ui';

const buyerSchema = z.object({
  user_id: z.string().nullable(),
  display_name: z.string().nullish().transform((v) => v ?? null),
  email: z.string().nullish().transform((v) => v ?? null),
  phone_e164: z.string().nullish().transform((v) => v ?? null),
  joined_at: z.string().nullish().transform((v) => v ?? null),
  requests_total: z.coerce.number().optional().default(0),
  whatsapp_linked: z.boolean().optional().default(false),
});
type Buyer = z.infer<typeof buyerSchema>;

/** Who the buyer is: name, email and phone, for staff who may see them. Each view is audited. */
export function RequestBuyerCard({ requestId }: { requestId: string }) {
  const { role } = useAdminStore();
  const allowed = role === 'super_admin' || role === 'operations' || role === 'support';
  const [buyer, setBuyer] = useState<Buyer | null | undefined>(undefined);

  useEffect(() => {
    if (!allowed) return;
    const db = adminBrowserClient();
    if (!db) return;
    let live = true;
    void adminRpc(db, 'admin_get_request_buyer', { p_request_id: requestId }).then(({ data, error }) => {
      const parsed = buyerSchema.safeParse(data);
      if (live) setBuyer(!error && parsed.success ? parsed.data : null);
    });
    return () => {
      live = false;
    };
  }, [requestId, allowed]);

  if (!allowed) return null;
  return (
    <Panel title="Buyer" description="Contact details for staff only. Each view is recorded in the audit log.">
      {buyer === undefined ? (
        <div className="h-20 animate-pulse rounded-xl bg-card-muted" aria-busy="true" />
      ) : buyer === null ? (
        <p className="text-sm text-muted-foreground">The buyer details could not be loaded.</p>
      ) : !buyer.user_id ? (
        <p className="text-sm text-muted-foreground">This buyer has no AskAlert account yet. They reached us on WhatsApp.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-extrabold">{buyer.display_name ?? 'No name on file'} <RecordCode id={buyer.user_id} /></p>
            {buyer.whatsapp_linked ? <StatusBadge tone="success">WhatsApp linked</StatusBadge> : null}
          </div>
          <KeyFacts
            columns={2}
            items={[
              { label: 'Email', value: buyer.email ? <a className="break-all font-semibold text-orange-text underline" href={`mailto:${buyer.email}`}>{buyer.email}</a> : '—' },
              { label: 'Phone', value: buyer.phone_e164 ?? '—' },
              { label: 'Joined', value: buyer.joined_at ? formatWhen(buyer.joined_at) : '—' },
              { label: 'Requests', value: String(buyer.requests_total) },
            ]}
          />
          <Link
            href={`/users/detail/?id=${encodeURIComponent(buyer.user_id)}`}
            className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            Open the user
          </Link>
        </div>
      )}
    </Panel>
  );
}
