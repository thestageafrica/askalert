'use client';

import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAdminAuth } from '../lib/admin-auth';
import { mayOpenPage } from '../lib/roles';

export function RequireAdminAuth({ children }: { children: ReactNode }) {
  const { ready, user, role, mfaRequired, mfaVerified, supabaseConfigured } = useAdminAuth();
  const router = useRouter();
  const pathname = usePathname() || '/';

  useEffect(() => {
    if (!ready) {
      return;
    }
    if (!supabaseConfigured) {
      // Local/mock mode: allow shell without Supabase (role defaults in store).
      return;
    }
    if (!user || !role) {
      const next = encodeURIComponent(pathname);
      router.replace(`/sign-in/?next=${next}`);
      return;
    }
    if (mfaRequired && !mfaVerified) {
      const next = encodeURIComponent(pathname);
      router.replace(`/sign-in/?next=${next}`);
    }
  }, [mfaRequired, mfaVerified, pathname, ready, role, router, supabaseConfigured, user]);

  // The dashboard is not a money screen: finance starts on Payments.
  useEffect(() => {
    if (ready && role === 'finance' && pathname === '/') router.replace('/payments/');
  }, [pathname, ready, role, router]);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-surface/70">
        Checking your session…
      </div>
    );
  }

  if (supabaseConfigured && (!user || !role || (mfaRequired && !mfaVerified))) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-surface/70">
        Redirecting to sign in…
      </div>
    );
  }

  if (role && !mayOpenPage(role, pathname)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-navy-950 p-4 text-center text-sm text-surface">
        <p>Ask a super admin.</p>
        <Link href="/payments/" className="inline-flex min-h-11 items-center font-bold underline">Go to Payments</Link>
      </div>
    );
  }

  return <>{children}</>;
}
