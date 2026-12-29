'use client';

/** "Have a referral code?" on the sign-up form. Hidden while the switches are off, and never in the way of signing up. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { Button, Input, useTurnstile } from '@askalert/ui';
import { CODE_APPLIED, CODE_LENGTH, INVITE_APPLIED, checkCode, cleanCode, codeMessage, groupCode, hasInvite, inviteTicket, loadOffer, type SignUpSide } from '../../lib/plug/referral-code';

export function offerLine(bonusMinor: number): string {
  const first = 'You can send your first request on WhatsApp free.';
  return bonusMinor > 0 ? `${first} You also get ${formatNaira({ amountKobo: bonusMinor, currency: 'NGN' })} credit once your WhatsApp number is verified.` : first;
}

type FieldProps = {
  open: boolean; onOpen: () => void; code: string; onCode: (code: string) => void; invited: boolean; applied: boolean;
  busy: boolean; message: string; onApply: () => void; widget: ReactNode; bonusMinor: number;
};

export function ReferralCodeFieldView({ open, onOpen, code, onCode, invited, applied, busy, message, onApply, widget, bonusMinor }: FieldProps) {
  const id = useId();
  if (!open) {
    return (
      <button type="button" aria-expanded={false} onClick={onOpen} className="min-h-11 rounded-lg text-left text-sm font-bold text-orange-700 underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        Have a referral code?
      </button>
    );
  }
  return (
    <div className="space-y-2" role="group" aria-labelledby={id}>
      <p id={id} className="text-sm font-bold">Referral code</p>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            label="Code from a friend"
            value={groupCode(code)}
            placeholder={invited && !code ? INVITE_APPLIED : undefined}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={applied}
            onChange={(event) => onCode(cleanCode(event.target.value))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              onApply();
            }}
          />
        </div>
        <Button type="button" variant="secondary" className="min-h-11" loading={busy} loadingText="Checking…" disabled={applied || code.length !== CODE_LENGTH} onClick={onApply}>
          Apply
        </Button>
      </div>
      <p role="status" aria-live="polite" className="text-sm">{applied ? CODE_APPLIED : message || (invited && !code ? `${INVITE_APPLIED}.` : '')}</p>
      <p className="text-xs opacity-80">{offerLine(bonusMinor)}</p>
      {applied ? null : widget}
    </div>
  );
}

/** `field` goes in the form; `ticket` gives the sign-up its ticket: the typed code first, then the opened invite, or nothing. */
export function useReferralCode(mode: SignUpSide): { field: ReactNode; ticket: () => Promise<string | null> } {
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const [offer, setOffer] = useState({ on: false, bonusMinor: 0 });
  const [invited, setInvited] = useState(false);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);
  const typed = useRef<string | null>(null);

  useEffect(() => {
    let gone = false;
    void loadOffer().then(async (next) => {
      if (gone || !next.on) return;
      setOffer(next);
      if ((await hasInvite()) && !gone) {
        setInvited(true);
        setOpen(true);
      }
    });
    return () => {
      gone = true;
    };
  }, []);

  const apply = async () => {
    if (busy || typed.current || code.length !== CODE_LENGTH) return;
    setMessage('');
    const reply = await captcha.run((token) => checkCode(code, token, mode), () => setBusy(true));
    setBusy(false);
    if (!reply) return;
    if (reply.ok && reply.ticket) {
      typed.current = reply.ticket;
      setApplied(true);
    } else setMessage(codeMessage(reply.code));
  };

  return {
    field: offer.on ? (
      <ReferralCodeFieldView open={open} onOpen={() => setOpen(true)} code={code} onCode={(next) => { setCode(next); setMessage(''); }} invited={invited}
        applied={applied} busy={busy} message={message} onApply={() => void apply()} widget={captcha.widget} bonusMinor={offer.bonusMinor} />
    ) : null,
    ticket: async () => {
      if (!offer.on) return null;
      if (!typed.current && code.length === CODE_LENGTH && !message) await apply();
      return typed.current ?? (invited ? inviteTicket(mode) : null);
    },
  };
}
