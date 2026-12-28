'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { securityMessage } from '../../lib/auth/account-security';
import { startEnrolment, turnOffTwoFactor, verifyCode, type Enrolment } from '../../lib/auth/account-mfa';
import { AuthenticatorCode, FreshCheckFields, NO_PROOF } from './fresh-check';
import { RecoveryCodes } from './recovery-codes';
import { SecurityCard } from './security-card';
import { StepUpDialog } from './step-up-dialog';
import { TwoFactorSetup } from './two-factor-setup';

export function TwoFactorSection({ on, onChange, onUnsavedCodes }: { on: boolean | null; onChange: (on: boolean) => void; onUnsavedCodes: (unsaved: boolean) => void }) {
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [asking, setAsking] = useState<'off' | 'renew' | null>(null);
  const [code, setCode] = useState('');
  const [proof, setProof] = useState(NO_PROOF);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const showCodes = (next: string[] | null) => {
    setCodes(next);
    onUnsavedCodes(next !== null);
  };

  const close = () => {
    setAsking(null);
    setProof(NO_PROOF);
    setError(null);
  };

  const start = async () => {
    setNotice(null);
    setBusy(true);
    const made = await startEnrolment();
    setBusy(false);
    if (!made) {
      setNotice(securityMessage(undefined));
      return;
    }
    setEnrolment(made);
    setStep(1);
    setCode('');
  };

  const confirm = async (entered: string) => {
    if (busy) return;
    setError(null);
    setBusy(true);
    const reply = await verifyCode(entered);
    setBusy(false);
    setCode('');
    if (!reply.ok) {
      setError(securityMessage(reply.code));
      return;
    }
    setEnrolment(null);
    showCodes(reply.recovery_codes ?? null);
    setStep(3);
    onChange(true);
    setNotice('Two-factor authentication is on.');
  };

  const turnOff = async () => {
    setBusy(true);
    setError(null);
    const reply = await turnOffTwoFactor(proof);
    setBusy(false);
    setProof((given) => ({ ...given, totp: '' }));
    if (!reply.ok) {
      setError(securityMessage(reply.code));
      return;
    }
    close();
    showCodes(null);
    onChange(false);
    setNotice('Two-factor authentication is off.');
  };

  const renew = async () => {
    setBusy(true);
    setError(null);
    const reply = await verifyCode(proof.totp, 'recovery_new');
    setBusy(false);
    setProof(NO_PROOF);
    if (!reply.ok) {
      setError(securityMessage(reply.code));
      return;
    }
    close();
    showCodes(reply.recovery_codes ?? null);
  };

  return (
    <SecurityCard
      id="two-factor"
      title="Two-factor"
      description={on ? 'You are asked for a code from your authenticator app when you sign in.' : 'Ask for a code from an authenticator app when you sign in.'}
      status={on === null ? undefined : on ? { text: 'On', tone: 'done' } : { text: 'Off', tone: 'todo' }}
      loading={on === null}
      notice={notice}
      actions={
        on === false && !enrolment ? (
          <Button type="button" className="min-h-11" loading={busy} onClick={() => void start()}>
            Turn on
          </Button>
        ) : on && !codes ? (
          <>
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => setAsking('renew')}>
              Create new recovery codes
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAsking('off')}>
              Turn off
            </Button>
          </>
        ) : null
      }
    >
      {enrolment ? (
        <TwoFactorSetup
          step={step}
          enrolment={enrolment}
          codes={null}
          code={code}
          error={error}
          busy={busy}
          onStep={(next) => {
            setError(null);
            setStep(next);
          }}
          onCode={(value) => {
            setError(null);
            setCode(value);
          }}
          onConfirm={(value) => void confirm(value)}
          onCancel={() => setEnrolment(null)}
          onFinish={() => showCodes(null)}
        />
      ) : null}
      {codes && step === 3 ? <TwoFactorSetup step={3} enrolment={null} codes={codes} code="" error={null} busy={false} onStep={setStep} onCode={setCode} onConfirm={() => undefined} onCancel={() => undefined} onFinish={() => { showCodes(null); setStep(1); }} /> : null}
      {codes && step !== 3 ? <RecoveryCodes codes={codes} onSaved={() => showCodes(null)} /> : null}

      <StepUpDialog
        open={asking === 'off'}
        onClose={close}
        intro="Turning off two-factor removes the extra step when you sign in."
        confirmLabel="Turn off two-factor"
        danger
        busy={busy}
        notice={error}
        onConfirm={() => void turnOff()}
      >
        <FreshCheckFields value={proof} onChange={setProof} heading={false} />
      </StepUpDialog>
      <StepUpDialog open={asking === 'renew'} onClose={close} intro="Your old codes will stop working." confirmLabel="Create new codes" busy={busy} notice={error} onConfirm={() => void renew()}>
        <AuthenticatorCode value={proof.totp} onChange={(totp) => setProof({ ...proof, totp })} recovery={false} autoFocus />
      </StepUpDialog>
    </SecurityCard>
  );
}
