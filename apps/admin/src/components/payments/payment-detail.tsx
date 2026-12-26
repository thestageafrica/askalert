'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { useAdminStore } from '../../lib/admin-store';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { statusLabel } from '../../lib/status-tone';
import { moneyProblem, type MoneyProblem } from '../../lib/money-errors';
import {
  REFUNDS_HREF,
  auditHref,
  bookingHref,
  chatHref,
  payoutHref,
  reconciliationHref,
  requestHref,
  userHref,
  vendorHref,
  verifyLinks,
} from '../../lib/payment-links';
import { paymentPageSchema, type PaymentPage } from '../../lib/payment-page';
import { MoneyProblemNotice } from '../money-problem';
import { EmptyState, ErrorState, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from '../admin-ui';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const money = (n: number | null) => (n === null ? 'Not known' : formatNairaFromKobo(n));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' }) : 'Not yet');

const COST_SOURCE: Record<string, string> = {
  settled: 'Worked out from the amount settled',
  reported: 'Reported by Flutterwave',
  reported_plus_vat: 'Flutterwave fee plus VAT added by us',
  estimated: 'Estimated from our rates',
};

function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex min-w-0 justify-between gap-3 border-b border-border/40 pb-1">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words text-right font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Go({ href, children }: { href: string | null; children: ReactNode }) {
  return href ? (
    <Link href={href} className="inline-flex min-h-11 items-center font-bold underline">
      {children}
    </Link>
  ) : (
    <span>{children}</span>
  );
}

const None = ({ text }: { text: string }) => <p className="text-sm text-muted-foreground">{text}</p>;

function People({ page }: { page: PaymentPage }) {
  const p = page.people;
  return (
    <Facts
      rows={[
        ['Buyer', p.buyer ? <Go href={userHref(p.buyer.user_id)}>{p.buyer.name} (BY-{p.buyer.code})</Go> : 'None'],
        ['Vendor', p.vendor ? <Go href={vendorHref(p.vendor.id)}>{p.vendor.name} (VN-{p.vendor.code})</Go> : 'No vendor'],
        ['Request', p.request ? <Go href={requestHref(p.request.id)}>{p.request.ref}</Go> : 'No request'],
        ['Booking', p.booking ? <Go href={bookingHref(p.booking.id)}>BK-{p.booking.code} ({statusLabel(p.booking.status)})</Go> : 'No booking'],
        ['Visit', p.visit ? `VS-${p.visit.code} (${statusLabel(p.visit.state)})` : 'No visit'],
        ['Lead', p.lead?.ref ? <Go href={requestHref(p.request?.id)}>{p.lead.ref}</Go> : 'No lead'],
        ['Quote', p.quote ? `Version ${p.quote.version}, ${money(p.quote.amount_minor)} (${statusLabel(p.quote.status)})` : 'No quote'],
        ['Chat', p.conversation_id ? <Go href={chatHref(p.conversation_id)}>Open in Chat viewer</Go> : 'No chat'],
      ]}
    />
  );
}

/** Super admin only. Each button calls the function the Fees report already uses. */
function Actions({ paymentId, onDone }: { paymentId: string; onDone: () => Promise<void> }) {
  const [form, setForm] = useState({ reason: '', amount: '', fee: '', ref: '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<MoneyProblem | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const reason = form.reason.trim();
  const ready = reason.length >= 5 && !busy;
  const kobo = (v: string) => Math.round(Number(v || '0') * 100);

  async function run(fn: string, args: Record<string, unknown>) {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    const { data, error } = await adminRpc(sb, fn, args);
    if (error) {
      setProblem(moneyProblem(error.message, { paymentId }));
    } else {
      setNotice((data as { ok?: boolean } | null)?.ok === false ? 'Not recorded: this payment is not paid.' : 'Recorded.');
    }
    await onDone();
    setBusy(false);
  }

  /** reconcile-payment records the reason and checks the role before it looks. */
  async function checkProvider() {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setProblem(null);
    const reply = await sb.functions.invoke('reconcile-payment', { body: { payment_id: paymentId, reason } });
    setNotice(reply.error ? 'The check did not run. Reload to see the current state.' : 'Checked with the provider.');
    await onDone();
    setBusy(false);
  }

  return (
    <Panel id="actions" title="Actions (super admin)" description="Each one needs a reason and is written to the audit log.">
      <div className="space-y-3">
        <Input label="Reason" value={form.reason} maxLength={500} onChange={set('reason')} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={!ready} onClick={() => void run('admin_mark_payment_settled', { p_payment_id: paymentId, p_reason: reason })}>
            Mark settled
          </Button>
          <Button type="button" variant="secondary" disabled={!ready} onClick={() => void run('admin_record_provider_fee_returned', { p_payment_id: paymentId, p_reason: reason })}>
            Provider returned its fee
          </Button>
          <Button type="button" variant="secondary" disabled={!ready} onClick={() => void checkProvider()}>
            Check with the provider
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Input label="Chargeback amount (₦)" inputMode="decimal" value={form.amount} onChange={set('amount')} />
          <Input label="Chargeback fee (₦)" inputMode="decimal" value={form.fee} onChange={set('fee')} />
          <Input label="Provider reference" value={form.ref} onChange={set('ref')} />
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={!ready || !form.amount || form.ref.trim().length < 3}
          onClick={() => void run('admin_record_chargeback', { p_payment_id: paymentId, p_amount_minor: kobo(form.amount), p_fee_minor: kobo(form.fee), p_provider_ref: form.ref.trim(), p_note: reason })}
        >
          Record chargeback
        </Button>
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {problem ? <MoneyProblemNotice problem={problem} /> : null}
      </div>
    </Panel>
  );
}

export function PaymentDetail() {
  const id = useSearchParams().get('id')?.trim() ?? '';
  const { role } = useAdminStore();
  const [page, setPage] = useState<PaymentPage | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb || !UUID.test(id)) {
      setState(UUID.test(id) ? 'failed' : 'missing');
      return;
    }
    const { data, error } = await adminRpc(sb, 'admin_payment_page', { p_payment_id: id });
    if (!error && data === null) {
      setState('missing');
      return;
    }
    const parsed = paymentPageSchema.safeParse(data);
    if (error || !parsed.success) {
      setState('failed');
      return;
    }
    setPage(parsed.data);
    setState('ready');
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (state === 'loading') return <LoadingRows rows={5} label="Loading the payment" />;
  if (state === 'missing') {
    return (
      <div className="space-y-4">
        <EmptyState title="No such payment" description="Pick one from the Payments list." />
        <Button href="/payments/" variant="secondary">Back to payments</Button>
      </div>
    );
  }
  if (state === 'failed' || !page) return <ErrorState message="The payment could not be loaded." onRetry={() => void load()} />;

  const { header: h, money: m, provider, flags, payouts, refunds } = page;
  const raised = [
    flags.fee_shortfall_minor > 0 ? `Fee shortfall ${money(flags.fee_shortfall_minor)}` : null,
    flags.excess_minor > 0 ? `Excess ${money(flags.excess_minor)}` : null,
    flags.variance_minor !== 0 ? `Variance ${money(flags.variance_minor)}` : null,
    flags.negative_margin ? 'Negative margin' : null,
    flags.open_dispute ? 'Open dispute' : null,
    flags.report ? 'Chat reported' : null,
    flags.chat_held ? 'Chat message held' : null,
  ].filter((x): x is string => x !== null);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Payment"
        title={`${h.reference} · ${money(h.total_minor)}`}
        description={`${statusLabel(h.purpose)} · ${h.provider} · created ${when(h.created_at)} · paid ${when(h.paid_at)}`}
        badges={<StatusBadge status={h.status} />}
      />

      <Panel id="flags" title="Flags">
        {raised.length === 0 ? <None text="Nothing to look at." /> : (
          <ul className="flex flex-wrap gap-2">
            {raised.map((f) => <li key={f}><StatusBadge tone="danger">{f}</StatusBadge></li>)}
          </ul>
        )}
      </Panel>

      <Panel id="money" title="Money">
        <div className="space-y-5">
          <Facts
            rows={[
              ['Price', money(m.price_minor)],
              ["VAT on AskAlert's fee", money(m.vat_minor)],
              ['Payment processing fee', money(m.processing_fee_minor)],
              ['Fixed fee', money(m.fixed_fee_minor)],
              ['Rounding', money(m.rounding_minor)],
              ['Total paid', money(m.total_minor)],
              ['Flutterwave cost', money(m.provider_cost_minor)],
              ['Cost source', m.cost_source ? (COST_SOURCE[m.cost_source] ?? m.cost_source) : 'No figure'],
              ['Observed rate', m.observed_rate_pct === null ? 'Not known' : `${m.observed_rate_pct}%`],
              ['Flutterwave owes AskAlert', money(m.expected_settlement_minor)],
              ['Settled amount', money(m.settled_minor)],
              ['Settled on', when(m.settled_at)],
              ['Marked settled by', m.settled_by ?? 'Nobody yet'],
              ['Difference', money(m.difference_minor)],
              ['Commission', money(m.commission_minor)],
              ['Vendor share', money(m.vendor_share_minor)],
              ['Payout fee', money(m.payout_fee_minor)],
              ['Net to vendor', money(m.net_to_vendor_minor)],
            ]}
          />
          <div>
            <h3 className="mb-1 text-sm font-extrabold">Ledger lines</h3>
            {m.ledger.length === 0 ? <None text="Nothing posted." /> : (
              <div className="overflow-x-auto aa-scroll">
                <table className="w-full min-w-[30rem] text-xs">
                  <thead><tr className="text-left text-muted-foreground"><th className="py-1">When</th><th>Account</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
                  <tbody>
                    {m.ledger.map((l, i) => (
                      <tr key={i} className="border-t border-border/50">
                        <td className="py-1">{when(l.at)}</td>
                        <td>{statusLabel(l.account)}</td>
                        <td className="text-right tabular-nums">{l.debit_minor ? money(l.debit_minor) : ''}</td>
                        <td className="text-right tabular-nums">{l.credit_minor ? money(l.credit_minor) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div>
            <h3 className="mb-1 text-sm font-extrabold">Invoice, receipt and tax invoice numbers</h3>
            {m.documents.length === 0 ? <None text="None issued." /> : (
              <ul className="text-sm">{m.documents.map((d) => <li key={`${d.kind}-${d.number}`}>{statusLabel(d.kind)}: {d.number}</li>)}</ul>
            )}
          </div>
        </div>
      </Panel>

      <Panel id="people" title="People and work"><People page={page} /></Panel>

      <Panel id="payout" title="Payout">
        {payouts.length === 0 ? <None text="No payout for this payment." /> : (
          <ul className="space-y-3">
            {payouts.map((o) => (
              <li key={o.id} className="rounded-2xl border border-border p-3">
                <Facts
                  rows={[
                    ['Amount', money(o.amount_minor)],
                    ['Status', statusLabel(o.status)],
                    ['Method', o.method === 'manual' ? 'By hand' : o.method === 'automatic' ? 'Automatic' : 'Not recorded'],
                    ['Handled by', o.handled_by ?? 'Not recorded'],
                    ['Reference', o.reference ?? 'None'],
                    ['Paid', when(o.paid_at)],
                  ]}
                />
                <div className="flex flex-wrap gap-4 text-sm">
                  <Go href={payoutHref(o.id)}>Payouts card</Go>
                  <Go href={reconciliationHref(h.id)}>Reconciliation row</Go>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel id="refunds" title="Refunds">
        {refunds.length === 0 ? <None text="No refunds." /> : (
          <ul className="space-y-1 text-sm">
            {refunds.map((f) => (
              <li key={f.id}>
                {money(f.amount_minor)}{f.covers === 'processing_fee' ? ' (processing fee)' : ''} · {statusLabel(f.status)} · approved by {f.approved_by} on {when(f.approved_at)}
              </li>
            ))}
          </ul>
        )}
        <div className="text-sm"><Go href={REFUNDS_HREF}>Refunds to send</Go></div>
      </Panel>

      <Panel id="provider" title="Provider">
        <div className="space-y-4">
          <Facts
            rows={[
              ['Provider reference', provider.reference ?? 'None'],
              ['Our reference', provider.tx_ref ?? 'None'],
              ['Provider status', provider.status ? statusLabel(provider.status) : 'No checkout'],
              ['Failure', provider.failure ?? 'None'],
              ['Checkout attempts', String(provider.attempts.length)],
              ['Failed events', String(provider.events.filter((e) => e.failed).length)],
            ]}
          />
          <div>
            <h3 className="mb-1 text-sm font-extrabold">Webhook events</h3>
            {provider.events.length === 0 ? <None text="None received." /> : (
              <ul className="text-xs">{provider.events.map((e, i) => <li key={i}>{e.type} · {when(e.at)}{e.failed ? ' · failed' : ''}</li>)}</ul>
            )}
          </div>
          <div>
            <h3 className="mb-1 text-sm font-extrabold">Checkout attempts</h3>
            {provider.attempts.length === 0 ? <None text="None." /> : (
              <ul className="text-xs">{provider.attempts.map((a, i) => <li key={i}>{statusLabel(a.status)} · {when(a.at)}</li>)}</ul>
            )}
          </div>
        </div>
      </Panel>

      <Panel id="timeline" title="Timeline">
        <ul className="space-y-1 text-sm">
          {page.timeline.map((t, i) => (
            <li key={i}><span className="font-semibold">{statusLabel(t.step)}</span> · {when(t.at)} · {t.by ?? 'Not recorded'}</li>
          ))}
        </ul>
      </Panel>

      <Panel id="verify" title="Verify">
        <ul className="flex flex-wrap gap-x-5 text-sm">
          {verifyLinks({
            paymentId: h.id,
            bookingId: page.people.booking?.id ?? null,
            buyerId: page.people.buyer?.user_id ?? null,
            vendorId: page.people.vendor?.id ?? null,
            conversationId: page.people.conversation_id,
            hasPayout: payouts.length > 0,
            isVisit: page.people.visit !== null,
          }).map((l) => <li key={l.label}><Go href={l.href}>{l.label}</Go></li>)}
        </ul>
      </Panel>

      <Panel id="audit" title="Audit entries">
        {page.audit.length === 0 ? <None text="No staff or system entries." /> : (
          <ul className="space-y-1 text-xs">{page.audit.map((a, i) => <li key={i}>{statusLabel(a.action)} · {a.by ?? 'System'} · {when(a.at)}</li>)}</ul>
        )}
        <div className="text-sm"><Go href={auditHref(h.id)}>Open the audit log</Go></div>
      </Panel>

      {role === 'super_admin' ? <Actions paymentId={h.id} onDone={load} /> : null}
    </div>
  );
}
