'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@askalert/ui';
import { securityMessage } from '../../lib/auth/account-security';
import { askAlertWhatsAppDigits } from '../../lib/auth/phone';
import { countdown, countdownAnnouncement, secondsUntil, WHATSAPP_CODE_SECONDS } from '../../lib/auth/second-step-ui';
import { whileVisible } from '../../lib/while-visible';
import { CopyButton } from './copy-button';
import { Spinner, WhatsAppGlyph } from './security-icons';

export type WaStarted = { ok: boolean; code?: string; login?: string; attempt?: string };
export type WaChecked = { ok: boolean; status?: string; code?: string };

const ENDED: Record<string, string> = {
  blocked: 'This sign-in was blocked.',
  expired: 'The code has expired.',
};

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-orange-500 text-xs font-extrabold text-navy-900">{number}</span>
      <div className="min-w-0 flex-1 space-y-2 text-sm font-semibold text-foreground">{children}</div>
    </li>
  );
}

/** The three steps, and where this attempt stands. */
export function WhatsAppSteps({ login, status, secondsLeft, onAgain }: { login: string; status: string; secondsLeft: number; onAgain: () => void }) {
  const message = `LOGIN ${login}`;
  const open = (status === 'waiting' || status === 'asked') && secondsLeft > 0;
  const ended = ENDED[status] ?? (secondsLeft > 0 ? null : ENDED.expired);
  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        <Step number={1}>
          <p>Tap Open WhatsApp</p>
          <Button href={`https://wa.me/${askAlertWhatsAppDigits()}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" className="w-full sm:w-auto" disabled={!open}>
            <WhatsAppGlyph />
            Open WhatsApp
          </Button>
        </Step>
        <Step number={2}>
          <p>Send the message that is already filled in</p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card-muted p-3">
            <code className={`font-mono text-lg font-bold text-foreground ${open ? '' : 'line-through opacity-60'}`}>{message}</code>
            <CopyButton text={message} />
          </div>
        </Step>
        <Step number={3}>
          <p>Reply 1 to allow</p>
        </Step>
      </ol>
      <div className="flex min-h-11 items-center justify-between gap-2 text-sm text-muted-foreground">
        <p role="status" className="flex items-center gap-2">
          {open ? <Spinner /> : null}
          {status === 'asked' && open ? 'Now reply 1 in WhatsApp to allow it.' : (ended ?? 'Waiting for your message…')}
        </p>
        {open ? <p aria-hidden className="tabular-nums">Expires in {countdown(secondsLeft)}</p> : null}
        <p role="status" className="sr-only">{open ? countdownAnnouncement(secondsLeft) : ''}</p>
      </div>
      {!open && status !== 'allowed' ? (
        <Button type="button" className="min-h-11 w-full" onClick={onAgain}>
          Get a new code
        </Button>
      ) : null}
      <p className="text-sm text-foreground">Only send it if you started this sign-in.</p>
      <details className="text-sm text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">No reply?</summary>
        <p>If you sent STOP to AskAlert before, send START first.</p>
      </details>
    </div>
  );
}

/** The person sends the code to AskAlert, replies 1 there, and this page notices. */
export function WhatsAppLogin({ start, check, onDone }: { start: () => Promise<WaStarted>; check: (attempt: string) => Promise<WaChecked>; onDone: () => void }) {
  const [sent, setSent] = useState<WaStarted | null>(null);
  const [status, setStatus] = useState('waiting');
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(0);
  const calls = useRef({ start, check, onDone });
  calls.current = { start, check, onDone };

  const begin = useCallback(async () => {
    setSent(null);
    setStatus('waiting');
    const reply = await calls.current.start();
    setNow(Date.now());
    setDeadline(Date.now() + WHATSAPP_CODE_SECONDS * 1000);
    setSent(reply);
  }, []);

  useEffect(() => {
    void begin();
  }, [begin]);

  const open = status === 'waiting' || status === 'asked';
  useEffect(() => {
    const attempt = sent?.attempt;
    if (!attempt || !open) return;
    let busy = false;
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    // People leave for WhatsApp and come back: the answer is read at once then.
    const stop = whileVisible(() => {
      if (busy) return;
      busy = true;
      void calls.current.check(attempt).then((reply) => {
        busy = false;
        if (!reply.ok || !reply.status) return;
        setStatus(reply.status);
        if (reply.status === 'allowed') calls.current.onDone();
      });
    }, 3000);
    return () => {
      window.clearInterval(clock);
      stop();
    };
  }, [sent, open]);

  if (sent && !sent.ok) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm font-semibold text-notice-danger-text">
          {sent.code === 'locked' ? 'Too many tries. Wait and try again later.' : sent.code === 'blocked' ? securityMessage('blocked') : 'WhatsApp sign-in could not start. Try again.'}
        </p>
        <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => void begin()}>
          Get a new code
        </Button>
      </div>
    );
  }
  if (!sent?.login) {
    return (
      <p role="status" className="flex min-h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        Getting your code…
      </p>
    );
  }
  return <WhatsAppSteps login={sent.login} status={status} secondsLeft={secondsUntil(deadline, now)} onAgain={() => void begin()} />;
}
