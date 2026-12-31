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
  // A writer who signs in lands on the one area they have.
  useEffect(() => {
    if (access === 'open' && role === 'content_writer' && pathname === '/') router.replace('/posts/');
  }, [access, role, pathname, router]);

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
        <p>{role === 'content_writer' ? 'Your role has the Posts area.' : 'Ask a super admin.'}</p>
        <Link href={role === 'content_writer' ? '/posts/' : '/payments/'} className="inline-flex min-h-11 items-center font-bold underline">{role === 'content_writer' ? 'Go to Posts' : 'Go to Payments'}</Link>
      </div>
    );
  }

  return <>{children}</>;
}
