'use client';

/** Where a vendor invite link opens. It keeps the link's code in this browser and never says who sent it. */
import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Logo } from '@askalert/ui';
import { rememberInvite } from '../../lib/vendor/vendor-invite';

const STEPS = ['Tell us what you do and where you work.', 'Send your ID so we can check it.', 'Get requests from people near you and send your price.'];

export function VendorJoin() {
  const code = useSearchParams().get('i');
  useEffect(() => {
    rememberInvite(code);
  }, [code]);
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-background p-5 text-foreground">
      <Logo className="h-10 w-auto" />
      <section className="w-full max-w-md space-y-5 rounded-3xl border border-border bg-surface p-6">
        <h1 className="text-2xl font-extrabold">Get jobs in Lagos with AskAlert</h1>
        <ol className="space-y-3">
          {STEPS.map((step, i) => (
            <li key={step} className="flex gap-3 text-base">
              <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-orange-500 text-sm font-extrabold text-navy-950">{i + 1}</span>
              <span className="text-muted-foreground">{step}</span>
            </li>
          ))}
        </ol>
        <Button href="/auth/sign-up/?next=%2Fvendor%2Fonboarding%2F" className="min-h-12 w-full">Set up as a vendor</Button>
        <Button href="/auth/sign-in/?next=%2Fvendor%2Fonboarding%2F" variant="secondary" className="min-h-12 w-full">I have an account</Button>
        <p className="text-xs text-muted-foreground">We remember this link in this browser for 60 days, so we know which invite brought you. Nothing about you is saved until you sign up.</p>
      </section>
    </main>
  );
}
