'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { accountSecurity } from '../../lib/auth/account-security';
import { twoFactorState } from '../../lib/auth/account-mfa';
import { useAuth } from '../../lib/auth/auth-provider';
import { protectionChecks } from '../../lib/auth/second-step-ui';
import { AppHeader } from '../app/app-header';
import { ChangePasswordSection } from './change-password-section';
import { DevicesSection } from './devices-section';
import { ProtectionSummary } from './protection-summary';
import { TwoFactorSection } from './two-factor-section';
import { WhatsAppNumberSection } from './whatsapp-number-section';

export function SecurityView() {
  const { profile } = useAuth();
  const [twoFactor, setTwoFactor] = useState<boolean | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [unsavedCodes, setUnsavedCodes] = useState(false);

  useEffect(() => {
    void twoFactorState().then((state) => setTwoFactor(state?.on ?? null));
    void accountSecurity('status').then((reply) => setHasPassword(reply.has_password !== false));
  }, []);

  return (
    <div className="pb-8">
      <div className="lg:hidden">
        <AppHeader title="Security" subtitle="How you sign in, and who can." />
      </div>
      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Security</h1>
        <p className="mt-1 text-sm text-muted-foreground">How you sign in, and who can.</p>
      </div>
      <div className="space-y-4 px-4 pt-4 lg:px-0">
        <Link href="/app/account/" className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-2">
          Back to account
        </Link>
        <ProtectionSummary checks={protectionChecks({ password: hasPassword, twoFactor, whatsapp: Boolean(profile?.phoneVerifiedAt), unsavedCodes })} />
        <TwoFactorSection on={twoFactor} onChange={setTwoFactor} onUnsavedCodes={setUnsavedCodes} />
        <ChangePasswordSection hasPassword={hasPassword} />
        <WhatsAppNumberSection changeHref="/app/account/" />
        <DevicesSection />
      </div>
    </div>
  );
}
