'use client';

import { Button } from '@askalert/ui';
import { maskEmail } from '../../lib/auth/account-security';

/** Someone is already signed in here, maybe not the person holding the phone: say whose account, and wait. */
export function ClaimConfirm({ email, busy, onConfirm, onSwitch }: {
  email: string | null | undefined;
  busy: boolean;
  onConfirm: () => void;
  onSwitch: () => void;
}) {
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-foreground">{`Link this WhatsApp number to ${maskEmail(email)}?`}</p>
      <Button type="button" className="min-h-11 w-full" disabled={busy} onClick={onConfirm}>
        {busy ? 'Linking your WhatsApp number...' : 'Confirm'}
      </Button>
      <Button type="button" variant="secondary" className="min-h-11 w-full" disabled={busy} onClick={onSwitch}>
        Use a different account
      </Button>
    </div>
  );
}
