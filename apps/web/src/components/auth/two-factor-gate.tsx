'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { accountSecurity } from '../../lib/auth/account-security';
import { secondStepOwed } from '../../lib/auth/second-step-owed';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { TwoFactorChallenge } from './two-factor-challenge';

/** Pages that must work before the second step: getting in, and getting back in. */
const OPEN = ['/auth/sign-in', '/auth/sign-up', '/auth/forgot-password', '/auth/reset-password', '/auth/cancel-reset', '/contact'];

/**
 * A signed-in account with two-factor sees only the challenge until this session has passed it. The database
 * refuses it anyway; this is what the person sees.
 */
export function TwoFactorGate({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth();
  const pathname = usePathname() || '/';
  const owed = secondStepOwed(session);
  const token = session?.access_token;
  // null while the server is asked whether a recovery code already let this session through.
  const [passed, setPassed] = useState<boolean | null>(null);

  useEffect(() => {
    if (!owed) return;
    let live = true;
    setPassed(null);
    void accountSecurity('status').then(async (reply) => {
      // A staff reset removed the authenticator: take the new account details.
      if (reply.reset) await authClient()?.auth.refreshSession();
      if (live) setPassed(reply.ok && reply.second_step_ok === true);
    });
    return () => {
      live = false;
    };
  }, [owed, token]);

  if (!owed || passed === true || OPEN.some((path) => pathname.startsWith(path))) return <>{children}</>;
  if (passed === null) return <p className="p-6 text-center text-sm text-muted-foreground">Checking your sign-in…</p>;
  // Reload, so everything that was refused is asked for again.
  return <TwoFactorChallenge onPassed={() => window.location.reload()} onSignOut={() => void signOut()} />;
}
