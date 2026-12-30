'use client';

import Link from 'next/link';
import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { Button, Logo } from '@askalert/ui';
import { accountSecurity, deviceId, maskEmail, securityMessage } from '../../lib/auth/account-security';
import { passSecondStep } from '../../lib/auth/account-mfa';
import { useAuth } from '../../lib/auth/auth-provider';
import { challengeReducer, countdown, methodsFor, resendWaitSeconds, secondsUntil, startChallenge, type Method } from '../../lib/auth/second-step-ui';
import { CodeBoxes } from './code-boxes';
import { CodeField } from './code-field';
import { RememberDevice } from './remember-device';
import { LockGlyph, TickGlyph } from './security-icons';
import { StorySlideshow } from './story-slideshow';
import { WhatsAppLogin } from './whatsapp-login';

const LABELS: Record<Method, string> = { email: 'Email code', whatsapp: 'WhatsApp', totp: 'Authenticator' };
const QUIET = 'inline-flex min-h-11 items-center justify-center text-sm font-semibold text-foreground underline underline-offset-2';

/** The sign-in page's background and split, so this reads as the next step of the same screen. */
export function SecondStepShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-card md:bg-navy-950 lg:grid lg:h-dvh lg:grid-cols-[minmax(0,1.15fr)_minmax(22rem,0.85fr)] lg:overflow-hidden">
      <div className="relative hidden h-dvh lg:block">
        <StorySlideshow contentAlign="middle" className="h-full min-h-0" />
      </div>
      <main className="aa-scroll flex min-h-dvh flex-col md:items-center md:justify-center md:p-6 lg:h-dvh lg:min-h-0 lg:overflow-y-auto">
        <div className="flex w-full flex-1 flex-col gap-4 bg-card px-4 py-8 md:my-auto md:max-w-[27.5rem] md:flex-none md:rounded-[1.75rem] md:border md:border-border/60 md:p-8 md:shadow-[0_28px_80px_rgba(0,0,0,0.45)]">
          <Logo className="mx-auto h-9 w-auto dark:hidden" />
          <Logo variant="reversed" className="mx-auto hidden h-9 w-auto dark:block" />
          <h1 className="text-center text-2xl font-extrabold tracking-tight text-foreground">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}

export function MethodSwitch({ methods, value, onChange, disabled }: { methods: Method[]; value: Method; onChange: (method: Method) => void; disabled: boolean }) {
  if (methods.length < 2) return null;
  return (
    <div role="group" aria-label="How to check it is you" className="grid grid-flow-col auto-cols-fr gap-1 rounded-full bg-card-muted p-1">
      {methods.map((method) => (
        <button
          key={method}
          type="button"
          aria-pressed={method === value}
          disabled={disabled}
          onClick={() => onChange(method)}
          className={`min-h-11 rounded-full px-2 text-sm font-bold ${method === value ? 'bg-orange-500 text-navy-900' : 'text-foreground'}`}
        >
          {LABELS[method]}
        </button>
      ))}
    </div>
  );
}

/** Too many wrong codes. The server decides when it takes one again; the button only lets the person try. */
function LockedOut({ onAgain }: { onAgain: () => void }) {
  return (
    <div role="alert" className="space-y-1 rounded-2xl border border-warning bg-warning/10 p-4 text-center">
      <p className="text-sm font-extrabold text-foreground">Too many wrong codes</p>
      <p className="text-sm text-foreground">To keep the account safe we take no codes for a while, usually 15 minutes. Then try again.</p>
      <button type="button" className={QUIET} onClick={onAgain}>Try again</button>
    </div>
  );
}

export function TwoFactorChallenge({ need, whatsapp, onPassed, onSignOut }: { need: 'totp' | 'code' | 'frozen'; whatsapp?: boolean; onPassed: () => void; onSignOut: () => void }) {
  const { user } = useAuth();
  const [state, dispatch] = useReducer(challengeReducer, need === 'totp' ? 'totp' : 'code', startChallenge);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ code?: string } | null>(null);
  const [emailed, setEmailed] = useState(false);
  const [whatsappOpened, setWhatsappOpened] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(0);
  const [passed, setPassed] = useState(false);

  const wait = secondsUntil(resendAt, now);
  useEffect(() => {
    if (!wait) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [wait]);

  const done = () => {
    setPassed(true);
    window.setTimeout(onPassed, 700);
  };

  const sendEmail = async () => {
    setProblem(null);
    setBusy(true);
    const reply = await accountSecurity('code_send', { device: deviceId() });
    setBusy(false);
    setNow(Date.now());
    setResendAt(Date.now() + resendWaitSeconds(reply.ok ? undefined : (reply.code ?? 'failed')) * 1000);
    if (reply.ok) setEmailed(true);
    else setProblem({ code: reply.code });
  };

  const submit = async (code: string) => {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    const reply = await passSecondStep(state.method === 'email' ? 'code_verify' : state.recovery ? 'recovery_verify' : 'mfa_verify', code, state.remember);
    setBusy(false);
    dispatch({ type: 'code', value: '' });
    if (reply.ok) done();
    else setProblem({ code: reply.code });
  };

  const signOut = (
    <button type="button" className="min-h-11 self-center text-sm text-muted-foreground underline underline-offset-2" onClick={onSignOut}>
      Sign out
    </button>
  );

  if (need === 'frozen') {
    return (
      <SecondStepShell title="Account frozen">
        <p className="text-center text-sm text-foreground">Sign-in is frozen on this account. Contact support; we will check it is you.</p>
        <Link href="/contact/" className={QUIET}>
          Contact support
        </Link>
        {signOut}
      </SecondStepShell>
    );
  }

  const locked = problem?.code === 'locked';
  const message = problem ? securityMessage(problem.code) : null;
  const help =
    state.recovery ? 'Enter one of your recovery codes.'
    : state.method === 'totp' ? 'Enter the 6-digit code from your authenticator app'
    : state.method === 'whatsapp' ? 'Confirm on WhatsApp.'
    : emailed ? `We sent a code to ${maskEmail(user?.email)}. It works for 10 minutes.`
    : `Your password was right. We can email a code to ${maskEmail(user?.email)}.`;

  return (
    <SecondStepShell title="Check it's you">
      <div className="space-y-2 text-center">
        <p className="text-sm text-muted-foreground">{help}</p>
        {user?.email ? <p className="mx-auto w-fit max-w-full truncate rounded-full bg-card-muted px-3 py-1 text-xs font-semibold text-foreground">{maskEmail(user.email)}</p> : null}
      </div>
      {passed ? (
        <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-3 text-foreground">
          <span className="flex size-14 items-center justify-center rounded-full bg-success/15">
            <TickGlyph className="size-8" />
          </span>
          <p className="text-sm font-bold">Confirmed. Taking you in…</p>
        </div>
      ) : (
        <>
          <MethodSwitch
            methods={methodsFor(need, whatsapp === true)}
            value={state.method}
            disabled={busy}
            onChange={(method) => {
              setProblem(null);
              if (method === 'whatsapp') setWhatsappOpened(true);
              dispatch({ type: 'method', method });
            }}
          />
          <div className={need === 'totp' ? 'space-y-3' : 'min-h-64 space-y-3'}>
            {state.method === 'email' && !emailed ? (
              <>
                <Button type="button" className="min-h-11 w-full" loading={busy} disabled={wait > 0} onClick={() => void sendEmail()}>
                  {wait > 0 ? `Email me a code (in ${countdown(wait)})` : 'Email me a code'}
                </Button>
                <p role="alert" className="text-sm font-semibold text-notice-danger-text">{message}</p>
              </>
            ) : null}
            {state.method === 'totp' || (state.method === 'email' && emailed) ? (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit(state.code);
                }}
              >
                {state.recovery ? (
                  <>
                    <CodeField label="Recovery code" value={state.code} onChange={(value) => dispatch({ type: 'code', value })} recovery />
                    <p role="alert" className="min-h-6 text-sm font-semibold text-notice-danger-text">{locked ? null : message}</p>
                  </>
                ) : (
                  <CodeBoxes
                    key={state.method}
                    label="6-digit code"
                    hideLabel
                    autoFocus
                    disabled={busy || locked}
                    error={locked ? null : message}
                    value={state.code}
                    onChange={(value) => {
                      setProblem(null);
                      dispatch({ type: 'code', value });
                    }}
                    onComplete={(value) => void submit(value)}
                  />
                )}
                <Button type="submit" className="min-h-11 w-full" loading={busy} disabled={locked}>
                  Verify
                </Button>
                {locked ? <LockedOut onAgain={() => setProblem(null)} /> : null}
              </form>
            ) : null}
            {/* Kept once opened: switching back and forth must not spend another code. */}
            {whatsappOpened ? (
              <div hidden={state.method !== 'whatsapp'}>
                <WhatsAppLogin
                  start={() => accountSecurity('wa_start')}
                  check={(attempt) => accountSecurity('wa_check', { attempt, device: deviceId(), remember: state.remember })}
                  onDone={done}
                />
              </div>
            ) : null}
            {state.method === 'email' && emailed ? (
              <button type="button" className={`${QUIET} w-full disabled:no-underline disabled:opacity-60`} disabled={busy || wait > 0} onClick={() => void sendEmail()}>
                {wait > 0 ? `Send a new code (in ${countdown(wait)})` : 'Send a new code'}
              </button>
            ) : null}
          </div>
          <RememberDevice checked={state.remember} onChange={(on) => dispatch({ type: 'remember', on })} />
        </>
      )}
      {need === 'totp' && !passed ? (
        <div className="flex flex-wrap items-center justify-center gap-x-6">
          <button
            type="button"
            className={QUIET}
            onClick={() => {
              setProblem(null);
              dispatch({ type: 'recovery', on: !state.recovery });
            }}
          >
            {state.recovery ? 'Use my authenticator app' : 'Use a recovery code'}
          </button>
          <Link href="/contact/" className={QUIET}>
            Lost your device?
          </Link>
        </div>
      ) : null}
      <p className="flex items-center justify-center gap-2 text-center text-xs text-muted-foreground">
        <LockGlyph />
        AskAlert never asks for this code by message.
      </p>
      {signOut}
    </SecondStepShell>
  );
}
