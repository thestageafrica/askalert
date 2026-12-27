'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@askalert/ui';
import { recovery, securityMessage } from '../../lib/auth/account-security';
import { CodeField } from './code-field';
import { PasswordField } from './password-field';
import { WhatsAppLogin } from './whatsapp-login';

/** WhatsApp says yes, then a new password; with two-factor on, a code from the app or a recovery code too. */
export function WhatsAppReset({ onEmail }: { onEmail: () => void }) {
  const [allowed, setAllowed] = useState<{ attempt: string; needCode: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (done) {
    return (
      <p role="status" className="text-sm text-foreground">
        Password changed. Every device was signed out.{' '}
        <Link href="/auth/sign-in/" className="font-semibold underline underline-offset-2">
          Sign in
        </Link>
      </p>
    );
  }

  const save = async () => {
    if (!allowed) return;
    setNotice(null);
    setBusy(true);
    const reply = await recovery('wa_reset', { attempt: allowed.attempt, password, code: code.trim() });
    setBusy(false);
    setCode('');
    if (reply.ok) setDone(true);
    else setNotice(securityMessage(reply.code));
  };

  return (
    <div className="space-y-4">
      {allowed ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <PasswordField value={password} onChange={setPassword} />
          <p className="text-xs text-muted-foreground">At least 10 characters.</p>
          {allowed.needCode ? <CodeField label="Code from your app, or a recovery code" value={code} onChange={setCode} recovery /> : null}
          {notice ? (
            <p role="alert" className="text-sm text-foreground">
              {notice}
            </p>
          ) : null}
          <Button type="submit" className="min-h-11 w-full" loading={busy}>
            Set new password
          </Button>
        </form>
      ) : (
        <WhatsAppLogin
          start={() => recovery('wa_start', { purpose: 'recovery' })}
          check={async (attempt) => {
            const reply = await recovery('wa_check', { attempt });
            if (reply.status === 'allowed') setAllowed({ attempt, needCode: reply.need_code === true });
            return reply;
          }}
          onDone={() => undefined}
        />
      )}
      <button type="button" className="min-h-11 text-sm font-semibold text-foreground underline underline-offset-2" onClick={onEmail}>
        Email me a link instead
      </button>
    </div>
  );
}
