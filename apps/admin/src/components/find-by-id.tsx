'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { PERSON_ID_WORDS as W } from '@askalert/core';
import { Button } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { bookingHref, paymentHref, requestHref, userHref, vendorHref } from '../lib/payment-links';
import { adminBrowserClient } from '../lib/supabase-browser';

const foundSchema = z.object({ kind: z.enum(['user', 'vendor', 'booking', 'request', 'payment']), id: z.string() }).nullable();
const PAGE = { user: userHref, vendor: vendorHref, booking: bookingHref, request: requestHref, payment: paymentHref };

/** Where an answer of admin_find_by_id leads. Null when nothing was found. */
export function foundHref(data: unknown): string | null {
  const found = foundSchema.safeParse(data);
  return found.success && found.data ? PAGE[found.data.kind](found.data.id) : null;
}

/** The box in the header: an ID in, the right page open. */
export function FindById({ onFound }: { onFound?: () => void }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const find = async () => {
    const client = adminBrowserClient();
    if (!client || !text.trim()) return;
    setBusy(true);
    const { data, error } = await adminRpc(client, 'admin_find_by_id', { p_text: text.trim() });
    setBusy(false);
    const href = error ? null : foundHref(data);
    if (!href) return setProblem(error ? 'The search did not work. Try again.' : W.staffNotFound);
    setText('');
    setProblem(null);
    onFound?.();
    router.push(href);
  };
  return (
    <form role="search" className="relative flex w-full items-center gap-2 sm:w-auto" onSubmit={(event) => { event.preventDefault(); void find(); }}>
      <input
        aria-label={`${W.staffFind}. ${W.staffFindHint}`}
        title={`${W.staffFindHint}. ${W.staffWarning}`}
        placeholder={W.staffFind}
        autoComplete="off"
        maxLength={60}
        className="min-h-11 w-full min-w-0 rounded-full border border-border bg-card px-4 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 sm:w-44 xl:w-56"
        value={text}
        onChange={(event) => { setText(event.target.value); setProblem(null); }}
      />
      <Button type="submit" variant="secondary" disabled={busy || !text.trim()}>Find</Button>
      {problem ? <p role="alert" className="absolute right-0 top-full z-50 mt-1 w-64 rounded-xl border border-border bg-card p-3 text-sm text-foreground shadow-lg">{problem}</p> : null}
    </form>
  );
}
