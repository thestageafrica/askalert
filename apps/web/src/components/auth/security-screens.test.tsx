import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { protectionChecks } from '../../lib/auth/second-step-ui';
import { CodeBoxes } from './code-boxes';
import { CopyButton } from './copy-button';
import { DeviceList } from './devices-section';
import { ProtectionSummary } from './protection-summary';
import { RecoveryCodes } from './recovery-codes';
import { SecurityCard } from './security-card';
import { StepUpDialog } from './step-up-dialog';
import { MethodSwitch } from './two-factor-challenge';
import { StepIndicator } from './two-factor-setup';
import { WhatsAppSteps } from './whatsapp-login';

vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ user: null }) }));

const html = renderToStaticMarkup;
const nothing = () => undefined;

describe('Check it\'s you', () => {
  it('has six numeric boxes, the first taking the autofilled code', () => {
    const out = html(<CodeBoxes label="Code" value="12" onChange={nothing} />);
    expect(out.match(/inputMode="numeric"/g)).toHaveLength(6);
    expect(out.match(/autoComplete="one-time-code"/g)).toHaveLength(1);
    expect(out).not.toContain('aria-invalid');
  });

  it('shows an error under the boxes and marks them', () => {
    const out = html(<CodeBoxes label="Code" value="" onChange={nothing} error="That code is not right, or it has expired." />);
    expect(out.match(/aria-invalid="true"/g)).toHaveLength(6);
    expect(out).toMatch(/role="alert"[^>]*>That code is not right/);
  });

  it('switches method only when there is a choice', () => {
    const out = html(<MethodSwitch methods={['email', 'whatsapp']} value="email" onChange={nothing} disabled={false} />);
    expect(out).toContain('aria-pressed="true"');
    expect(out).toContain('WhatsApp');
    expect(html(<MethodSwitch methods={['totp']} value="totp" onChange={nothing} disabled={false} />)).toBe('');
  });

  it('WhatsApp: three steps, a countdown, then a new code once expired', () => {
    const waiting = html(<WhatsAppSteps login="123 456" status="waiting" secondsLeft={272} onAgain={nothing} />);
    for (const text of ['Tap Open WhatsApp', 'Send the message that is already filled in', 'LOGIN 123 456', 'Copy', 'Reply 1 to allow', 'Expires in 4:32', 'Only send it if you started this sign-in.', 'No reply?', 'send START first']) {
      expect(waiting).toContain(text);
    }
    expect(waiting).not.toContain('Get a new code');
    for (const [status, secondsLeft] of [['expired', 100], ['waiting', 0]] as const) {
      const over = html(<WhatsAppSteps login="123 456" status={status} secondsLeft={secondsLeft} onAgain={nothing} />);
      expect(over).toContain('The code has expired.');
      expect(over).toContain('Get a new code');
      expect(over).not.toContain('Expires in');
    }
  });

  it('opens as a dialog and leaves nothing when closed', () => {
    const dialog = (open: boolean) =>
      html(<StepUpDialog open={open} onClose={nothing} intro="Why." confirmLabel="Remove number" danger busy={false} notice={null} onConfirm={nothing}>x</StepUpDialog>);
    expect(dialog(false)).toBe('');
    expect(dialog(true)).toMatch(/role="dialog" aria-modal="true" aria-label="Check it&#x27;s you"/);
    expect(dialog(true)).toContain('items-end');
    expect(dialog(true)).not.toMatch(/type="submit"[^>]*from-orange-500/);
  });
});

describe('Security screens', () => {
  const summary = (input: Parameters<typeof protectionChecks>[0]) => html(<ProtectionSummary checks={protectionChecks(input)} />);

  it('summary: the light-tint notice only while two-factor is off', () => {
    const off = summary({ password: true, twoFactor: false, whatsapp: false, unsavedCodes: false });
    expect(off).toContain('bg-notice-danger');
    expect(off).toContain('href="#two-factor"');
    expect(off).toContain(': to do');
    expect(summary({ password: true, twoFactor: true, whatsapp: true, unsavedCodes: false })).not.toMatch(/bg-notice-danger|: to do/);
    expect(summary({ password: null, twoFactor: null, whatsapp: false, unsavedCodes: false })).toContain(': checking');
  });

  it('a loading card shows a placeholder and no actions', () => {
    const out = html(<SecurityCard title="Password" description="d" loading actions={<button type="button">Change password</button>} />);
    expect(out).toContain('aria-busy="true"');
    expect(out).not.toContain('Change password');
  });

  it('setup: the step indicator, and recovery codes with Copy all, Download and a gated Finish', () => {
    expect(html(<StepIndicator step={2} />)).toMatch(/aria-current="step"[^>]*>2\. Enter code/);
    const out = html(<RecoveryCodes codes={['aaaaa-bbbbb', 'ccccc-ddddd']} onSaved={nothing} />);
    expect(out).toContain('grid-cols-2');
    expect(out).toContain('Copy all');
    expect(out).toContain('Download');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Finish/);
    expect(html(<CopyButton text="k" label="Copy key" />)).toContain('Copy key');
  });

  it('lists devices with browser, system, last use and a named Remove', () => {
    const out = html(<DeviceList devices={[{ id: 'd1', browser: 'Chrome', os: 'Android', last_used_at: '2027-01-02T10:00:00Z' }]} onRemove={nothing} />);
    expect(out).toContain('Chrome on Android');
    expect(out).toContain('Last used');
    expect(out).toContain('aria-label="Remove Chrome on Android"');
  });
});
