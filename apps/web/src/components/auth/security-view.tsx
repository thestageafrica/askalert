'use client';

import Link from 'next/link';
import { ChangePasswordSection } from './change-password-section';
import { TwoFactorSection } from './two-factor-section';
import { WhatsAppNumberSection } from './whatsapp-number-section';

function ComingNext({ title }: { title: string }) {
  return (
    <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
      <h2 className="text-sm font-bold text-foreground">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">Coming next.</p>
    </section>
  );
}

export function SecurityView() {
  return (
    <div className="space-y-4 px-4 pt-4 lg:px-0">
      <Link href="/app/account/" className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-2">
        Back to account
      </Link>
      <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Security</h1>
      <ChangePasswordSection />
      <WhatsAppNumberSection />
      <TwoFactorSection />
      <ComingNext title="Devices" />
    </div>
  );
}
