'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  buildWhatsAppVerifyUrl,
  callPhoneRpc,
  describePhoneVerifyError,
  maskPhoneE164,
  phoneHintError,
  toE164Phone,
} from '../../lib/auth/phone';

type PendingState = {
  id: string;
  code: string;
  phoneE164: string;
  expiresAt: string;
  mismatchSenderPhone: string | null;
};

type WhatsAppVerifyCardProps = {
  /** Current number to verify (optional — if omitted or changing, user can type one). */
  initialPhone?: string | null;
  /** True when user is changing an already-verified number. */
  isChangeFlow?: boolean;
  /** Called once WhatsApp verification succeeds. */
  onVerified?: () => void;
  /** Optional cancel callback (e.g. closing the Change Number form). */
  onCancel?: () => void;
};

function formatCountdown(secondsLeft: number): string {
  const s = Math.max(0, Math.floor(secondsLeft));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function WhatsAppVerifyCard({
  initialPhone,
  isChangeFlow = false,
  onVerified,
  onCancel,
}: WhatsAppVerifyCardProps) {
  const client = authClient();
  const [phoneInput, setPhoneInput] = useState(initialPhone ?? '');
  const [pending, setPending] = useState<PendingState | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [verifiedDone, setVerifiedDone] = useState(false);

  const startVerification = useCallback(
    async (rawPhone: string) => {
      if (!client) return;
      const hint = phoneHintError(rawPhone);
      if (hint) {
        setError(hint);
        return;
      }
      const normalized = toE164Phone(rawPhone);
      if (!normalized) {
        setError('Enter a valid Nigerian WhatsApp number.');
        return;
      }

      setBusy(true);
      setError(null);
      setStatusMessage(null);

      const { data, error: rpcError } = await callPhoneRpc<{
        id?: string;
        code?: string;
        phone_e164?: string;
        expires_at?: string;
      }>(client, 'request_phone_verification', {
        p_phone: normalized,
      });

      setBusy(false);
      if (rpcError) {
        setError(describePhoneVerifyError(rpcError.message));
        return;
      }

      const row = data ?? {};
      if (!row.id || !row.code || !row.phone_e164 || !row.expires_at) {
        setError('We could not generate a verification code. Try again.');
        return;
      }

      setPending({
        id: row.id,
        code: row.code,
        phoneE164: row.phone_e164,
        expiresAt: row.expires_at,
        mismatchSenderPhone: null,
      });
    },
    [client],
  );

  // Live 1-second countdown while a code is pending.
  useEffect(() => {
    if (!pending) return;
    const tick = () => {
      const diff = (new Date(pending.expiresAt).getTime() - Date.now()) / 1000;
      setSecondsLeft(Math.max(0, Math.floor(diff)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [pending]);

  // Poll phone_verification_status() every 3 seconds while pending.
  useEffect(() => {
    if (!client || !pending || verifiedDone) return;
    const poll = async () => {
      const { data } = await callPhoneRpc<{
        verified?: boolean;
        phone_e164?: string | null;
        latest?: {
          id?: string;
          status?: string;
          phone_e164?: string | null;
          mismatch_sender_phone?: string | null;
        } | null;
      }>(client, 'phone_verification_status');
      const row = data ?? {};

      if (row.latest?.id === pending.id && row.latest.status === 'used') {
        setVerifiedDone(true);
        setPending(null);
        setStatusMessage('Your WhatsApp number is verified.');
        onVerified?.();
        return;
      }
      if (!isChangeFlow && row.verified && row.phone_e164 === pending.phoneE164) {
        setVerifiedDone(true);
        setPending(null);
        setStatusMessage('Your WhatsApp number is verified.');
        onVerified?.();
        return;
      }
      if (row.latest?.id === pending.id && row.latest.status === 'expired') {
        setPending(null);
        setError('That code expired. Tap Send a fresh code to try again.');
        return;
      }
      if (row.latest?.id === pending.id && row.latest.mismatch_sender_phone) {
        setPending((prev) =>
          prev
            ? { ...prev, mismatchSenderPhone: row.latest?.mismatch_sender_phone ?? null }
            : prev,
        );
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [client, isChangeFlow, onVerified, pending, verifiedDone]);

  const cancelPending = async () => {
    if (client) {
      await callPhoneRpc(client, 'cancel_phone_verification');
    }
    setPending(null);
    setError(null);
    onCancel?.();
  };

  if (!client) return null;

  if (verifiedDone) {
    return (
      <div
        role="status"
        className="rounded-2xl border border-orange-500/30 bg-orange-500/10 p-4 text-sm font-semibold text-foreground"
      >
        {statusMessage ?? 'Your WhatsApp number is verified.'}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="wa-verify-title"
      className="space-y-3 rounded-2xl border border-border/70 bg-card p-4 shadow-sm"
    >
      <div>
        <p className="text-xs font-extrabold uppercase tracking-wide text-orange-text">
          WhatsApp activation
        </p>
        <h3 id="wa-verify-title" className="mt-1 text-base font-extrabold text-foreground">
          {isChangeFlow ? 'Verify your new WhatsApp number' : 'Verify on WhatsApp'}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {isChangeFlow
            ? 'Your current verified number stays active until your new WhatsApp number is verified.'
            : 'Send a one-time code from your WhatsApp number to AskAlert so we know the number is yours.'}
        </p>
      </div>

      {!pending ? (
        <div className="space-y-3">
          <Input
            label={isChangeFlow ? 'New WhatsApp number' : 'WhatsApp number'}
            type="tel"
            autoComplete="tel"
            placeholder="0803 123 4567"
            value={phoneInput}
            onChange={(event) => setPhoneInput(event.target.value)}
          />
          {error ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11 flex-1"
              loading={busy}
              loadingText="Creating code…"
              onClick={() => void startVerification(phoneInput)}
            >
              Get verification code
            </Button>
            {onCancel ? (
              <Button type="button" variant="ghost" className="min-h-11" onClick={onCancel}>
                Cancel
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl border border-border/70 bg-background/70 p-3">
            <p className="text-xs text-muted-foreground">
              Send this exact message from{' '}
              <span className="font-semibold text-foreground">
                {maskPhoneE164(pending.phoneE164) ?? pending.phoneE164}
              </span>
              :
            </p>
            <div className="mt-2 flex items-center justify-between gap-2">
              <code className="rounded-lg bg-muted px-3 py-1.5 font-mono text-sm font-extrabold tracking-wider text-foreground">
                VERIFY {pending.code}
              </code>
              <Button
                type="button"
                variant="secondary"
                className="min-h-11"
                onClick={() => {
                  void navigator.clipboard?.writeText(`VERIFY ${pending.code}`);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {secondsLeft > 0
                ? `Code expires in ${formatCountdown(secondsLeft)}. Checking automatically…`
                : 'Code expired. Tap Resend for a new code.'}
            </p>
          </div>

          {pending.mismatchSenderPhone ? (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs text-danger"
            >
              <p className="font-semibold">
                You sent the code from a different WhatsApp number (
                {maskPhoneE164(pending.mismatchSenderPhone) ?? 'different number'}).
              </p>
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 w-full"
                onClick={() => {
                  const alt = pending.mismatchSenderPhone ?? '';
                  setPhoneInput(alt);
                  void startVerification(alt);
                }}
              >
                Use this WhatsApp number instead
              </Button>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <a
              href={buildWhatsAppVerifyUrl(pending.code)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-orange-500 px-5 text-sm font-extrabold text-navy-950 transition hover:bg-orange-400"
            >
              Open WhatsApp to verify
            </a>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={busy}
              onClick={() => void startVerification(pending.phoneE164)}
            >
              Resend
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => void cancelPending()}
            >
              Cancel
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            On a computer? Open WhatsApp on your phone and send{' '}
            <span className="font-mono font-semibold text-foreground">VERIFY {pending.code}</span>{' '}
            to AskAlert, or click Open WhatsApp to use WhatsApp Web.
          </p>
          <p className="text-xs text-muted-foreground">
            Do you use a WhatsApp username? The code still works. We may not see your number, so sign in with your email.
          </p>
        </div>
      )}
    </section>
  );
}
