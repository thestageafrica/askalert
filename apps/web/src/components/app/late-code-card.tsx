'use client';

/** Account: "Enter a referral code", for a few days after signing up. Renders nothing when it is not open to this person. */
import { useEffect, useState } from 'react';
import { Button, Input, useTurnstile } from '@askalert/ui';
import { CODE_APPLIED, CODE_LENGTH, cleanCode, enterLateCode, groupCode, lateMessage, loadLateEntry, type LateEntry } from '../../lib/plug/referral-code';
import { lagosDate } from '../../lib/app/plan-hub';

export function LateCodeCard() {
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const [entry, setEntry] = useState<LateEntry | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    void loadLateEntry().then(setEntry);
  }, []);
  if (!entry?.open) return null;

  const send = async () => {
    if (code.length !== CODE_LENGTH || busy) return;
    setMessage('');
    const reply = await captcha.run((token) => enterLateCode(code, token), () => setBusy(true));
    setBusy(false);
    if (!reply) return;
    setDone(reply.ok);
    setMessage(reply.ok ? CODE_APPLIED : lateMessage(reply.code));
  };

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4" aria-labelledby="late-code">
      <h2 id="late-code" className="text-sm font-extrabold text-foreground">Enter a referral code</h2>
      <p className="text-xs text-muted-foreground">Did a friend invite you? You can add their code{entry.until ? ` until ${lagosDate(entry.until)}` : ''}, before your first paid job.</p>
      {done ? null : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <Input label="Code from a friend" value={groupCode(code)} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            onChange={(event) => { setCode(cleanCode(event.target.value)); setMessage(''); }} />
          {captcha.widget}
          <Button type="submit" className="min-h-11" loading={busy} loadingText="Checking…" disabled={code.length !== CODE_LENGTH}>Apply code</Button>
        </form>
      )}
      <p role="status" aria-live="polite" className="text-sm text-foreground">{message}</p>
    </section>
  );
}
