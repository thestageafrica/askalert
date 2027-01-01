'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '../../lib/auth/auth-provider';

/** Never while someone is paying. The account pages say it themselves, with a small chip and a card in Settings. */
const QUIET = ['/checkout', '/app/payment', '/app/account', '/vendor/account'];

export const hasTwoFactor = (factors: { status: string }[] | undefined): boolean => Boolean(factors?.some((factor) => factor.status === 'verified'));

export function twoFactorBannerShows(factors: { status: string }[] | undefined, signedIn: boolean, pathname: string): boolean {
  return signedIn && !hasTwoFactor(factors) && !QUIET.some((path) => pathname.startsWith(path));
}

/** Sits in the page flow below the header, so it cannot cover or move it. There is no way to dismiss it. */
export function TwoFactorBanner() {
  const { user } = useAuth();
  const pathname = usePathname() || '/';
  if (!twoFactorBannerShows(user?.factors, Boolean(user), pathname)) return null;
  return (
    <div role="status" className="border-b border-notice-danger-border bg-notice-danger px-4 py-2 text-center text-sm leading-5 text-notice-danger-text">
      <p>
        Your account is not protected by two-factor authentication.{' '}
        {/* Padding on an inline link widens the tap area without making the notice taller. */}
        <Link
          href={`${pathname.startsWith('/vendor') ? '/vendor' : '/app'}/account/security/#two-factor`}
          className="rounded-sm py-3 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-notice-danger-text"
        >
          Set it up now.
        </Link>
      </p>
    </div>
  );
}
