'use client';

import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { AdminAuthShell } from '../../components/admin-auth-shell';
import { adminStaff, staffMessage } from '../../lib/staff-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';

/** The emailed invitation link. The token stays in the part of the address no server receives, and in memory. */
export default function AcceptInvitePage() {
  const [token, setToken] = useState<string | null>(null);
  const [invited, setInvited] = useState<{ email: string; existing: boolean } | null>(null);
  const [checked, setChecked] = useState(false);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const found = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (!found) {
      setChecked(true);
      return;
    }
    setToken(found);
    // Take the token out of the address bar and history.
    window.history.replaceState(null, '', window.location.pathname);
    void adminStaff({ action: 'open', token: found }).then((reply) => {
      if (reply.ok && reply.email) setInvited({ email: reply.email, existing: reply.existing === true });
      setChecked(true);
    });
  }, []);

  async function accept() {
    if (!token || !invited) return;
    if (!invited.existing && password !== again) {
      setError('The two passwords are not the same.');
      return;
    }
    setBusy(true);
    setError(null);
    const client = adminBrowserClient();
    // Whoever was signed in on this browser is not the person who was invited.
    await client?.auth.signOut({ scope: 'local' });
    const reply = await adminStaff({ action: 'accept', token, password });
    if (!client || !reply.ok || !reply.session) {
      setBusy(false);
      setError(staffMessage(reply.code));
      return;
    }
    await client.auth.setSession(reply.session);
    // The sign-in screen takes them through two-factor setup before anything else opens.
    window.location.href = '/sign-in/';
  }

  if (!checked) {
    return <AdminAuthShell title="Checking your invitation" subtitle="One moment."><span /></AdminAuthShell>;
  }
  if (!invited) {
    return (
      <AdminAuthShell title="This link does not work" subtitle="It may have been used, replaced, revoked or expired. Ask a super admin to send a new one.">
        <Button href="/sign-in/" variant="secondary">Go to sign in</Button>
      </AdminAuthShell>
    );
  }
  return (
    <AdminAuthShell
      title={invited.existing ? 'Accept your invitation' : 'Set your password'}
      subtitle={invited.existing ? 'You already have an AskAlert account. Enter its password.' : 'Next you will set up two-factor authentication.'}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void accept();
        }}
      >
        <p className="break-all text-sm font-semibold text-navy-900">{invited.email}</p>
        <Input label="Password" type="password" autoComplete={invited.existing ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} />
        {invited.existing ? null : <Input label="Password again" type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} />}
        {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
        <Button type="submit" loading={busy}>Continue</Button>
        {invited.existing ? (
          <p className="text-sm text-navy-900">
            Never set a password, or forgot it?{' '}
            <a className="inline-flex min-h-11 items-center font-semibold underline" href="https://www.askalert.com/auth/forgot-password/" target="_blank" rel="noreferrer">
              Reset it on askalert.com
            </a>
            , then open the invitation email again.
          </p>
        ) : null}
      </form>
    </AdminAuthShell>
  );
}
