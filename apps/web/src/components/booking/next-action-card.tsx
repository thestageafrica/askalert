'use client';

import { useState } from 'react';
import { parseNairaInput } from '@askalert/payments/browser';
import { Button, Input, cn } from '@askalert/ui';
import { useStagedCopy } from '../../lib/staged-wording';
import {
  actionCopy,
  disabledReasonText,
  inputKindFor,
  money,
  isUsable,
  secondaryLabel,
  type ActionInput,
  type BookingAction,
  type BookingPlan,
} from '../../lib/app/booking-plan';
import { QuoteComposer } from './quote-composer';

type Props = {
  plan: BookingPlan;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onRun: (action: BookingAction, input: ActionInput) => void;
};

/** Actions whose own title is a button (the rest are sentences with buttons under them). */
const PRIMARY_BUTTON_KEYS = new Set([
  'set_visit_time',
  'buyer_ready',
  'pay_inspection_fee',
  'pay_balance',
  'pay_service',
  'pay_change_order',
  'accept_job_price',
  'send_job_price',
  'send_job_price_form',
  'revise_job_quote',
  'send_fixed_price',
  'mark_visit_done',
  'mark_viewing_done',
  'confirm_viewing',
  'viewing_not_happened',
  'start_job',
  'mark_job_done',
  'raise_extra_work',
  'confirm_job_done',
  'rate_vendor',
]);

/** The browser gives a local date and time; the visit is always in Lagos time (UTC+1, no daylight saving). */
function lagosToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(`${value}:00+01:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function nowLocalInput(): string {
  const d = new Date(Date.now() + 3600_000);
  return d.toISOString().slice(0, 16);
}

/**
 * The one thing to do now. Everything on this card comes from plan.next_action; a button that
 * the server marked disabled shows why. Forms open in place for actions that need typing.
 */
export function NextActionCard({ plan, busy, error, notice, onRun }: Props) {
  const action = plan.next_action;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [text, setText] = useState('');
  const [mats, setMats] = useState(false);
  const [transport, setTransport] = useState(false);
  const [rating, setRating] = useState(5);
  const [when, setWhen] = useState('');
  const [code, setCode] = useState('');
  const wording = useStagedCopy();

  if (!action) {
    return null;
  }

  const copy = actionCopy(plan, action, wording);
  // The old Reschedule key is replaced by 'propose_reschedule', which has a server function.
  // The server also sends 'send_job_price_form', which is the same button as 'send_job_price'.
  const secondary = (action.secondary ?? []).filter((s) => s.key !== 'reschedule' && s.key !== 'send_job_price_form');
  const terminal = Boolean(plan.terminal);

  const submit = (a: BookingAction) => {
    const kind = inputKindFor(a.key);
    const input: ActionInput = {};
    if (kind === 'amount' || kind === 'amount_terms' || kind === 'amount_text') {
      const minor = parseNairaInput(amount);
      if (!minor || minor <= 0) return;
      input.amountMinor = minor;
    }
    if (kind === 'amount_terms') {
      input.includesMaterials = mats;
      input.includesTransport = transport;
      input.text = text;
    }
    if (kind === 'amount_text' || kind === 'text') {
      if (text.trim().length < 5) return;
      input.text = text.trim();
    }
    if (kind === 'rating') {
      input.rating = rating;
      input.text = text.trim();
    }
    if (kind === 'datetime' || kind === 'datetime_reason') {
      const iso = lagosToIso(when);
      if (!iso) return;
      input.visitAt = iso;
      if (kind === 'datetime_reason') input.text = text.trim();
    }
    if (kind === 'code') input.code = code.trim();
    if (kind === 'reason_optional') input.text = text.trim();
    onRun(a, input);
  };

  const press = (a: BookingAction) => {
    if (
      a.key === 'decline_job_price' &&
      !window.confirm(
        `Decline this price? The booking closes${(plan.credited_fee_minor ?? 0) > 0 ? ` and your ${money(plan.credited_fee_minor)} inspection fee is not refunded` : ''}. You can ask for changes instead.`,
      )
    ) {
      return;
    }
    if (a.key === 'viewing_not_happened' && !window.confirm('Tell AskAlert the viewing did not happen? Our team checks the check-in record and contacts you both.')) return;
    if (a.key === 'report_no_price' && !window.confirm('Tell AskAlert that no job price has arrived? The vendor’s payout is paused while our team checks.')) return;
    if (a.key === 'report_inspection_not_done' && !window.confirm('Tell AskAlert the inspection did not happen? Our team checks the visit record and contacts you both.')) return;
    if (inputKindFor(a.key) === 'none') {
      onRun(a, {});
      return;
    }
    setOpenKey(openKey === a.key ? null : a.key);
  };

  const renderButton = (a: BookingAction, label: string, variant: 'primary' | 'secondary' | 'ghost') => {
    const usable = isUsable(a);
    return (
      <div key={a.key} className="flex flex-col">
        <Button
          type="button"
          variant={variant === 'primary' ? undefined : variant}
          className="min-h-11 w-full"
          disabled={!usable || busy}
          loading={busy && openKey === null}
          onClick={() => press(a)}
        >
          {label}
        </Button>
        {!usable ? <p className="mt-1 text-xs text-muted-foreground">{disabledReasonText(a.disabled_reason)}</p> : null}
        {openKey === a.key ? renderForm(a) : null}
      </div>
    );
  };

  const renderForm = (a: BookingAction) => {
    const kind = inputKindFor(a.key);
    if (kind === 'quote_lines') {
      return (
        <div className="mt-2 rounded-2xl border border-border/60 bg-card-muted p-3">
          <QuoteComposer
            key={plan.job_quote?.version ?? 0}
            initialItems={plan.job_quote?.items ?? null}
            initialNote={plan.job_quote?.note ?? ''}
            submitLabel={plan.job_quote ? 'Send new price' : 'Send'}
            busy={busy}
            onSubmit={({ items, note }) => onRun(a, { items, text: note })}
          />
        </div>
      );
    }
    return (
      <div className="mt-2 space-y-2 rounded-2xl border border-border/60 bg-card-muted p-3">
        {kind === 'datetime' || kind === 'datetime_reason' ? (
          <>
            <Input label="Date and time (Lagos time)" type="datetime-local" value={when} min={nowLocalInput()} onChange={(e) => setWhen(e.target.value)} />
            {kind === 'datetime_reason' ? <Input label="Reason (optional)" value={text} onChange={(e) => setText(e.target.value)} /> : null}
          </>
        ) : null}
        {kind === 'code' ? (
          <Input
            label="Arrival code from the buyer (4 digits)"
            inputMode="numeric"
            maxLength={4}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
        ) : null}
        {kind === 'code' ? <p className="text-xs text-muted-foreground">If the buyer is not there, leave the code empty to check in and wait.</p> : null}
        {kind === 'reason_optional' ? (
          <>
            <Input label="Reason (optional)" value={text} onChange={(e) => setText(e.target.value)} />
            <p className="text-xs text-muted-foreground">Refunds follow the cancellation rules for how close the visit is.</p>
          </>
        ) : null}
        {kind !== 'text' && kind !== 'rating' && kind !== 'datetime' && kind !== 'datetime_reason' && kind !== 'code' && kind !== 'reason_optional' ? (
          <Input
            label={a.key === 'negotiate_job_price' ? 'Your offer (₦)' : kind === 'amount_text' ? 'Extra amount (₦)' : 'Price (₦)'}
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))}
          />
        ) : null}
        {kind === 'amount_terms' ? (
          <>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={mats} onChange={(e) => setMats(e.target.checked)} /> Includes materials
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={transport} onChange={(e) => setTransport(e.target.checked)} /> Includes transport
            </label>
            <Input label="Conditions (optional)" value={text} onChange={(e) => setText(e.target.value)} />
          </>
        ) : null}
        {kind === 'amount_text' || kind === 'text' ? (
          <Input
            label={a.key === 'report_issue' ? 'What went wrong?' : a.key === 'request_quote_changes' ? 'What should change?' : 'Reason'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        ) : null}
        {kind === 'rating' ? (
          <>
            <div className="flex gap-1" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} out of 5`}
                  onClick={() => setRating(n)}
                  className={cn('min-h-11 min-w-11 rounded-full text-2xl', n <= rating ? 'text-orange-text' : 'text-muted-foreground')}
                >
                  {n <= rating ? '★' : '☆'}
                </button>
              ))}
            </div>
            <label className="block text-sm font-semibold text-foreground">
              Your review (optional)
              <textarea
                rows={4}
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="What went well? What could be better?"
                className="mt-1 w-full rounded-xl border border-border bg-card p-3 text-base font-normal text-foreground"
              />
            </label>
          </>
        ) : null}
        <Button type="button" className="min-h-11 w-full" disabled={busy} loading={busy} onClick={() => submit(a)}>
          {a.key === 'cancel_visit' ? 'Cancel the visit' : a.key === 'vendor_arrive' ? 'Check in' : kind === 'rating' ? 'Send rating' : 'Send'}
        </Button>
      </div>
    );
  };

  return (
    <section
      aria-live="polite"
      className={cn(
        'space-y-3 rounded-[1.5rem] border p-4 shadow-sm',
        terminal ? 'border-border/70 bg-card' : 'border-orange-500/40 bg-gradient-to-br from-orange-500/10 to-card',
      )}
    >
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
          {plan.caller_role === 'vendor' ? 'Your next step' : 'Next step'}
        </p>
        <p className="mt-1 text-base font-extrabold text-foreground">{copy.title}</p>
        {copy.body ? <p className="mt-1 text-sm text-muted-foreground">{copy.body}</p> : null}
      </div>

      {PRIMARY_BUTTON_KEYS.has(action.key) ? renderButton(action, copy.button ?? secondaryLabel(action), 'primary') : null}
      {secondary.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {secondary.map((s) =>
            PRIMARY_BUTTON_KEYS.has(s.key) && !['accept_job_price', 'revise_job_quote', 'viewing_not_happened'].includes(s.key)
              ? renderButton(s, actionCopy(plan, s, wording).button ?? secondaryLabel(s), 'primary')
              : renderButton(s, secondaryLabel(s), s.key === 'accept_fixed_price' || s.key === 'agree_skip_inspection' || s.key === 'accept_visit_change' ? 'primary' : 'ghost'),
          )}
        </div>
      ) : null}

      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
