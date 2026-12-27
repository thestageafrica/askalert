'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '../../lib/auth/auth-provider';

/** Never while someone is paying. */
const QUIET = ['/checkout', '/app/payment'];

export function twoFactorBannerShows(factors: { status: string }[] | undefined, signedIn: boolean, pathname: string): boolean {
  return signedIn && !factors?.some((factor) => factor.status === 'verified') && !QUIET.some((path) => pathname.startsWith(path));
}

/** Sits in the page flow below the header, so it cannot cover or move it. There is no way to dismiss it. */
export function TwoFactorBanner() {
  const { user } = useAuth();
  const pathname = usePathname() || '/';
  if (!twoFactorBannerShows(user?.factors, Boolean(user), pathname)) return null;
  return (
    <aside
      aria-label="Security warning"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-[color-mix(in_srgb,var(--danger)_78%,black)] px-4 py-2 text-center text-sm font-semibold text-white"
    >
      <p>Your account is not protected by two-factor authentication. Set it up now.</p>
      <Link
        href="/app/account/security/"
        className="inline-flex min-h-11 items-center rounded-full bg-white px-4 text-sm font-bold text-navy-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        Set up
      </Link>
    </aside>
  );
}
