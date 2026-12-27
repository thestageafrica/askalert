'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { AuthShell } from '../../../components/auth/auth-shell';
import { PasswordField } from '../../../components/auth/password-field';
import { recovery, securityMessage } from '../../../lib/auth/account-security';
import { useAuth } from '../../../lib/auth/auth-provider';

export default function ResetPasswordPage() {
  const { session, signOut } = useAuth();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token') ?? '');
  }, []);

  const save = async () => {
    setNotice(null);
    if (password !== again) {
      setNotice('The two passwords do not match.');
      return;
    }
    setLoading(true);
    const reply = await recovery('reset', { token: token ?? '', password });
    setLoading(false);
    if (!reply.ok) {
      setNotice(reply.code === 'bad_link' ? 'This link has been used or has expired. Ask for a new one.' : securityMessage(reply.code));
      return;
    }
    if (session) await signOut();
    setDone(true);
  };

  if (token === null) return <div className="min-h-screen bg-navy-950" />;

  return (
    <AuthShell
      title={done ? 'Password changed' : 'Set a new password'}
      subtitle={done ? 'Every device has been signed out. Sign in with your new password.' : 'At least 10 characters.'}
      footer={
        <Link href="/auth/forgot-password/" className="font-bold text-orange-700 dark:text-orange-400">
          Ask for a new link
        </Link>
      }
    >
      {done ? (
        <Button href="/auth/sign-in/" className="w-full">
          Sign in
        </Button>
      ) : !token ? (
        <Button href="/auth/forgot-password/" className="w-full">
          Forgot password
        </Button>
      ) : (
        <div className="space-y-4">
          <PasswordField label="New password" value={password} onChange={setPassword} showStrength autoComplete="new-password" />
          <PasswordField label="Confirm new password" value={again} onChange={setAgain} autoComplete="new-password" />
          {notice ? (
            <p role="alert" className="rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
              {notice}
            </p>
          ) : null}
          <Button className="w-full" loading={loading} onClick={() => void save()}>
            Save password
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
