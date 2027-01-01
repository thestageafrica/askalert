import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** Sign-in, sign-up and the other account pages are not for search results. */
export const metadata: Metadata = {
  title: 'Your account',
  robots: { index: false, follow: false },
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  return children;
}
