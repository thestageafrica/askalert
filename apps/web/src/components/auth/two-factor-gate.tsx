'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { accountSecurity, deviceId } from '../../lib/auth/account-security';
import { secondStepOwed } from '../../lib/auth/second-step-owed';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { tokenClaims } from '../../../../../supabase/functions/_shared/second-step';

// Fetched only by someone who owes the step, so other pages do not carry it.
const TwoFactorChallenge = dynamic(() => import('./two-factor-challenge').then((m) => m.TwoFactorChallenge));

/** Pages that must work before the second step: getting in, and getting back in. */
const OPEN = ['/auth/sign-in', '/auth/sign-up', '/auth/forgot-password', '/auth/reset-password', '/auth/cancel-reset', '/contact'];

type Answer = { sessionId: string; need: 'totp' | 'code' | 'frozen' | null; whatsapp: boolean };

/**
 * A signed-in person who still owes the second step sees only the challenge. The database refuses them anyway; this
 * is what they see.
 */
export function TwoFactorGate({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth();
  const pathname = usePathname() || '/';
  const owed = secondStepOwed(session);
  const sessionId = session ? (tokenClaims(session.access_token).session_id ?? session.user.id) : null;
  const [answer, setAnswer] = useState<Answer | null>(null);

  // Once per session: the server also notes the device, and lets a remembered one through.
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    void accountSecurity('status', { device: deviceId() }).then(async (reply) => {
      // A staff reset removed the authenticator: take the new account details.
      if (reply.reset) await authClient()?.auth.refreshSession();
      if (live) setAnswer({ sessionId, need: reply.ok && reply.second_step_ok ? null : (reply.need ?? 'code'), whatsapp: reply.whatsapp === true });
    });
    return () => {
      live = false;
    };
  }, [sessionId]);

  // A frozen account is told so however it signed in; the database refuses it either way.
  const frozen = answer?.sessionId === sessionId && answer?.need === 'frozen';
  if ((!owed && !frozen) || OPEN.some((path) => pathname.startsWith(path))) return <>{children}</>;
  if (!answer || answer.sessionId !== sessionId) return <p className="p-6 text-center text-sm text-muted-foreground">Checking your sign-in…</p>;
  if (!answer.need) return <>{children}</>;
  // Reload, so everything that was refused is asked for again.
  return <TwoFactorChallenge need={answer.need} whatsapp={answer.whatsapp} onPassed={() => window.location.reload()} onSignOut={() => void signOut()} />;
}
