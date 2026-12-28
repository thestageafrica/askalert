'use client';

import { Button } from '@askalert/ui';
import type { Enrolment } from '../../lib/auth/account-mfa';
import { CodeBoxes } from './code-boxes';
import { CopyButton } from './copy-button';
import { RecoveryCodes } from './recovery-codes';

const STEPS = ['Scan', 'Enter code', 'Save codes'];

export function StepIndicator({ step }: { step: 1 | 2 | 3 }) {
  return (
    <ol aria-label="Two-factor setup" className="grid grid-cols-3 gap-2">
      {STEPS.map((label, i) => (
        <li key={label} aria-current={i + 1 === step ? 'step' : undefined} className={`border-t-4 pt-1 text-xs font-bold ${i < step ? 'border-orange-500 text-foreground' : 'border-border text-muted-foreground'}`}>
          {i + 1}. {label}
        </li>
      ))}
    </ol>
  );
}

/** The three steps inside the card. The setup key stays in memory, so going back shows the same one. */
export function TwoFactorSetup({ step, enrolment, codes, code, error, busy, onStep, onCode, onConfirm, onCancel, onFinish }: {
  step: 1 | 2 | 3;
  enrolment: Enrolment | null;
  codes: string[] | null;
  code: string;
  error: string | null;
  busy: boolean;
  onStep: (step: 1 | 2) => void;
  onCode: (code: string) => void;
  onConfirm: (code: string) => void;
  onCancel: () => void;
  onFinish: () => void;
}) {
  return (
    <div className="space-y-3">
      <StepIndicator step={step} />
      {step === 1 && enrolment ? (
        <>
          <p className="text-sm text-foreground">Scan this with your authenticator app, or type the setup key.</p>
          <div className="space-y-2 rounded-xl border border-border p-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, never fetched */}
            <img src={enrolment.qr} alt="QR code for your authenticator app" width={192} height={192} className="mx-auto rounded-lg bg-surface p-2" />
            <p className="break-all text-center font-mono text-sm text-foreground">{enrolment.secret}</p>
            <CopyButton text={enrolment.secret} label="Copy key" className="w-full" />
          </div>
          <div className="flex gap-2">
            <Button type="button" className="min-h-11 flex-1" onClick={() => onStep(2)}>Next</Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={onCancel}>Cancel</Button>
          </div>
        </>
      ) : null}
      {step === 2 ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            onConfirm(code);
          }}
        >
          <CodeBoxes label="Code from your app" value={code} onChange={onCode} onComplete={onConfirm} error={error} disabled={busy} autoFocus />
          <div className="flex gap-2">
            <Button type="submit" className="min-h-11 flex-1" loading={busy}>Confirm code</Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => onStep(1)}>Back</Button>
          </div>
        </form>
      ) : null}
      {step === 3 && codes ? <RecoveryCodes codes={codes} onSaved={onFinish} /> : null}
    </div>
  );
}
