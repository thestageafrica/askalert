'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, lastFour, securityMessage } from '../../lib/auth/account-security';
import { useAuth } from '../../lib/auth/auth-provider';
import { FreshCheckFields, NO_PROOF } from './fresh-check';

/** The number, last four digits only, and the way to take it off the account. */
export function WhatsAppNumberSection() {
  const { profile, refreshAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState(NO_PROOF);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setNotice(null);
    const reply = await accountSecurity('remove_number', proof);
    setBusy(false);
    if (!reply.ok) {
      setNotice(securityMessage(reply.code));
      return;
    }
    setOpen(false);
    setProof(NO_PROOF);
    setNotice('Your WhatsApp number was removed.');
    await refreshAccount();
  };

  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
      <h2 className="text-sm font-bold text-foreground">WhatsApp number</h2>
      {profile?.phoneVerifiedAt ? (
        <p className="text-sm font-extrabold text-foreground">{lastFour(profile.phoneE164)}</p>
      ) : (
        <p className="text-sm text-muted-foreground">No verified WhatsApp number on this account.</p>
      )}
      {profile?.phoneVerifiedAt && !open ? (
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setOpen(true)}>
          Remove WhatsApp number
        </Button>
      ) : null}
      {open ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            You will stop getting AskAlert messages on this number. Your requests stay on your account.
          </p>
          <FreshCheckFields value={proof} onChange={setProof} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" loading={busy} onClick={() => void remove()}>
              Remove number
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
