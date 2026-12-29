'use client';

import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAdminAuth } from '../lib/admin-auth';
import { adminAccess } from '../lib/admin-access';
import { mayOpenPage } from '../lib/roles';

export function RequireAdminAuth({ children }: { children: ReactNode }) {
  const { ready, user, role, mfaChecked, mfaRequired, mfaVerified, supabaseConfigured } = useAdminAuth();
  const access = adminAccess({ ready, configured: supabaseConfigured, user: user !== null, role: role !== null, mfaChecked, mfaRequired, mfaVerified });
  const router = useRouter();
  const pathname = usePathname() || '/';

  useEffect(() => {
    if (access === 'sign_in' || access === 'second_step') router.replace(`/sign-in/?next=${encodeURIComponent(pathname)}`);
  }, [access, pathname, router]);

  // The dashboard is not a money screen: finance starts on Payments.
  useEffect(() => {
    if (ready && role === 'finance' && pathname === '/') router.replace('/payments/');
  }, [pathname, ready, role, router]);

  if (access === 'wait') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-surface/70">
        Checking your session…
      </div>
    );
  }

  if (access !== 'open') {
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
