'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@askalert/ui';
import { Row } from '../app/settings-parts';
import { accountSecurity, lastFour, securityMessage } from '../../lib/auth/account-security';
import { useAuth } from '../../lib/auth/auth-provider';
import { FreshCheckFields, NO_PROOF } from './fresh-check';
import { SecurityCard } from './security-card';
import { StepUpDialog } from './step-up-dialog';

const LINK = 'inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-2';

/** The number, last four digits only, and the way to take it off the account. `changeHref` is where it is changed. 'row' is one line of a settings card, with Remove only. */
export function WhatsAppNumberSection({ changeHref, look = 'card' }: { changeHref?: string; look?: 'card' | 'row' }) {
  const { profile, ready, refreshAccount } = useAuth();
  const [asking, setAsking] = useState(false);
  const [proof, setProof] = useState(NO_PROOF);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const verified = Boolean(profile?.phoneVerifiedAt);
  // Verified, but WhatsApp did not share a number: the person uses a username.
  const username = verified && !profile?.phoneE164;

  const remove = async () => {
    setBusy(true);
    setError(null);
    const reply = await accountSecurity('remove_number', proof);
    setBusy(false);
    if (!reply.ok) {
      setError(securityMessage(reply.code));
      return;
    }
    setAsking(false);
    setProof(NO_PROOF);
    setNotice('Your WhatsApp number was removed.');
    await refreshAccount();
  };

  const dialog = (
    <StepUpDialog
      open={asking}
      onClose={() => {
        setAsking(false);
        setProof(NO_PROOF);
        setError(null);
      }}
      intro="You will stop getting AskAlert messages on this number. Your requests stay on your account."
      confirmLabel="Remove number"
      danger
      busy={busy}
      notice={error}
      onConfirm={() => void remove()}
    >
      <FreshCheckFields value={proof} onChange={setProof} heading={false} />
    </StepUpDialog>
  );

  if (look === 'row') {
    return (
      <>
        <Row
          icon="chat"
          label="WhatsApp number"
          note={<>{verified ? `${username ? 'WhatsApp username account' : lastFour(profile?.phoneE164)}. ` : 'Not added. '}{verified ? 'To change it, open the Profile tab.' : 'Add it on the Profile tab.'}{notice ? <span role="status" className="block font-semibold text-foreground">{notice}</span> : null}</>}
          action={verified ? 'Remove' : undefined}
          onClick={verified ? () => setAsking(true) : undefined}
        />
        {asking ? <li>{dialog}</li> : null}
      </>
    );
  }

  return (
    <SecurityCard
      title="WhatsApp number"
      description={verified ? 'AskAlert messages you on this WhatsApp account.' : 'No verified WhatsApp number on this account.'}
      status={verified ? { text: 'Verified', tone: 'done' } : { text: 'Not added', tone: 'neutral' }}
      loading={!ready}
      notice={notice}
      actions={
        verified ? (
          <>
            {changeHref ? <Link href={changeHref} className={LINK}>Change</Link> : null}
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAsking(true)}>
              Remove
            </Button>
          </>
        ) : changeHref ? (
          <Link href={changeHref} className={LINK}>Add a number</Link>
        ) : null
      }
    >
      {username ? (
        <>
          <p className="text-base font-extrabold text-foreground">WhatsApp username account</p>
          <p className="text-sm text-muted-foreground">WhatsApp did not share your number with us. Sign in with your email, or send a WhatsApp sign-in code.</p>
        </>
      ) : verified ? <p className="text-base font-extrabold text-foreground">{lastFour(profile?.phoneE164)}</p> : null}
      {dialog}
    </SecurityCard>
  );
}
