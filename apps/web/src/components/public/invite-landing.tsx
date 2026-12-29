'use client';

/** Where an invite link ends up. It never says who sent it, and the address has no code. */
import { useSearchParams } from 'next/navigation';
import { Logo } from '@askalert/ui';

const BUTTON = 'flex min-h-12 w-full items-center justify-center rounded-full px-5 text-base font-extrabold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background';

export function InviteLanding() {
  const unknown = useSearchParams().get('state') === 'unknown';
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-background p-5 text-foreground">
      <Logo className="h-10 w-auto" />
      <section className="w-full max-w-md space-y-4 rounded-3xl border border-border bg-surface p-6">
        <h1 className="text-2xl font-extrabold">{unknown ? 'This invite is not open' : 'A friend invited you'}</h1>
        <p className="text-base text-muted-foreground">
          {unknown ? 'The link may be old or mistyped. You can still use AskAlert.' : 'Tell AskAlert what you need done in Lagos. We find vendors, compare their prices and help you book.'}
        </p>
        <a href="/auth/sign-up/" className={`${BUTTON} bg-orange-500 text-navy-950`}>Continue in the app</a>
        {/* A plain link: this address answers with WhatsApp, not with a page of the app. */}
        <a href="/p/whatsapp" className={`${BUTTON} border border-border text-foreground`}>Continue on WhatsApp</a>
        <p className="text-xs text-muted-foreground">
          {unknown ? 'Ask your friend for a new link, or type their code when you sign up.' : 'We remember this invite in this browser for you. Nothing else about you is saved until you sign up.'}
        </p>
      </section>
    </main>
  );
}
