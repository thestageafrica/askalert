'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@askalert/ui';
import { askAlertWhatsAppDigits } from '../../lib/auth/phone';

export type WaStarted = { ok: boolean; code?: string; login?: string; attempt?: string };
export type WaChecked = { ok: boolean; status?: string; code?: string };

const ENDED: Record<string, string> = {
  blocked: 'This sign-in was blocked.',
  expired: 'The code has expired.',
};

/** The person sends the code to AskAlert, replies 1 there, and this page notices. */
export function WhatsAppLogin({ start, check, onDone }: { start: () => Promise<WaStarted>; check: (attempt: string) => Promise<WaChecked>; onDone: () => void }) {
  const [sent, setSent] = useState<WaStarted | null>(null);
  const [status, setStatus] = useState('waiting');
  const calls = useRef({ start, check, onDone });
  calls.current = { start, check, onDone };

  const begin = useCallback(async () => {
    setSent(null);
    setStatus('waiting');
    setSent(await calls.current.start());
  }, []);

  useEffect(() => {
    void begin();
  }, [begin]);

  const open = status === 'waiting' || status === 'asked';
  useEffect(() => {
    const attempt = sent?.attempt;
    if (!attempt || !open) return;
    let busy = false;
    const timer = window.setInterval(() => {
      if (busy) return;
      busy = true;
      void calls.current.check(attempt).then((reply) => {
        busy = false;
        if (!reply.ok || !reply.status) return;
        setStatus(reply.status);
        if (reply.status === 'allowed') calls.current.onDone();
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [sent, open]);

  if (sent && !sent.ok) {
    return (
      <p role="alert" className="text-sm text-foreground">
        {sent.code === 'locked' ? 'Too many tries. Wait and try again later.' : 'WhatsApp sign-in could not start. Try again.'}
      </p>
    );
  }
  if (!sent?.login) return <p className="text-sm text-muted-foreground">Getting your code…</p>;
  const message = `LOGIN ${sent.login}`;
  return (
    <div className="space-y-3">
      <p className="text-sm text-foreground">Send this to AskAlert on WhatsApp:</p>
      <p className="rounded-2xl border border-border p-3 text-center font-mono text-lg font-bold text-foreground">{message}</p>
      <a
        href={`https://wa.me/${askAlertWhatsAppDigits()}?text=${encodeURIComponent(message)}`}
        target="_blank"
        rel="noreferrer"
        className="flex min-h-11 items-center justify-center rounded-full border border-border px-4 text-sm font-bold text-foreground"
      >
        Open WhatsApp
      </a>
      <p className="text-sm text-foreground">Only send it if you started this sign-in.</p>
      <p role="status" className="text-sm text-muted-foreground">
        {status === 'asked' ? 'Now reply 1 in WhatsApp to allow it.' : (ENDED[status] ?? 'Waiting for your message…')}
      </p>
      {!open && status !== 'allowed' ? (
        <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={() => void begin()}>
          Get a new code
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">No reply? If you sent STOP to AskAlert before, send START first.</p>
      )}
    </div>
  );
}
