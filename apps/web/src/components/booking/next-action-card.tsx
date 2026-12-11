'use client';

import { useState } from 'react';
import { parseNairaInput } from '@askalert/payments/browser';
import { Button, Input, cn } from '@askalert/ui';
import {
  actionCopy,
  disabledReasonText,
  inputKindFor,
  isUsable,
  secondaryLabel,
  type ActionInput,
  type BookingAction,
  type BookingPlan,
} from '../../lib/app/booking-plan';

type Props = {
  plan: BookingPlan;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onRun: (action: BookingAction, input: ActionInput) => void;
};

/** Actions whose own title is a button (the rest are sentences with buttons under them). */
const PRIMARY_BUTTON_KEYS = new Set([
  'pay_inspection_fee',
  'pay_balance',
  'pay_service',
  'pay_change_order',
  'accept_job_price',
  'send_job_price',
  'send_job_price_form',
  'send_fixed_price',
  'mark_visit_done',
  'start_job',
  'mark_job_done',
  'raise_extra_work',
  'confirm_job_done',
  'rate_vendor',
]);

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

  if (!action) {
    return null;
  }

  const copy = actionCopy(plan, action);
  // Reschedule has no server function yet, so it is not shown rather than shown and failing.
  const secondary = (action.secondary ?? []).filter((s) => s.key !== 'reschedule');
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
    if (kind === 'rating') input.rating = rating;
    onRun(a, input);
  };

  const press = (a: BookingAction) => {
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
    return (
      <div className="mt-2 space-y-2 rounded-2xl border border-border/60 bg-card-muted p-3">
        {kind !== 'text' && kind !== 'rating' ? (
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
            label={a.key === 'report_issue' ? 'What went wrong?' : 'Reason'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        ) : null}
        {kind === 'rating' ? (
          <div className="flex gap-1" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                onClick={() => setRating(n)}
                className={cn('min-h-11 min-w-11 rounded-full border text-sm font-bold', rating === n ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border')}
              >
                {n}
              </button>
            ))}
          </div>
        ) : null}
        <Button type="button" className="min-h-11 w-full" disabled={busy} loading={busy} onClick={() => submit(a)}>
          Send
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
            PRIMARY_BUTTON_KEYS.has(s.key) && s.key !== 'accept_job_price'
              ? renderButton(s, actionCopy(plan, s).button ?? secondaryLabel(s), 'primary')
              : renderButton(s, secondaryLabel(s), s.key === 'accept_fixed_price' || s.key === 'agree_skip_inspection' ? 'primary' : 'ghost'),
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
