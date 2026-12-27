'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, securityMessage } from '../../lib/auth/account-security';
import { FreshCheckFields, NO_PROOF } from './fresh-check';

/** Before a verified WhatsApp number is replaced. The database refuses the change without it. */
export function ConfirmNumberChange({ onConfirmed, onCancel }: { onConfirmed: () => void; onCancel: () => void }) {
  const [proof, setProof] = useState(NO_PROOF);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const confirm = async () => {
    setNotice(null);
    setBusy(true);
    const reply = await accountSecurity('number_change', proof);
    setBusy(false);
    if (reply.ok) onConfirmed();
    else setNotice(securityMessage(reply.code));
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void confirm();
      }}
    >
      <p className="text-sm text-foreground">Confirm it is you before changing the number.</p>
      <FreshCheckFields value={proof} onChange={setProof} />
      {notice ? (
        <p role="alert" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" className="min-h-11" loading={busy}>
          Continue
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
