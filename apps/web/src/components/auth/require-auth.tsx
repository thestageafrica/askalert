'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../../lib/auth/auth-provider';
import { safeNextPath, withNext } from '../../lib/auth/safe-next';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { ready, user, profile, supabaseConfigured } = useAuth();
  const router = useRouter();
  const pathname = usePathname() || '/app/';

  useEffect(() => {
    if (!ready) {
      return;
    }
    if (!supabaseConfigured) {
      return;
    }
    if (!user) {
      // Keep the query string: detail pages are /x/detail/?id=..., and a WhatsApp link opens one of them.
      const here = `${pathname}${typeof window === 'undefined' ? '' : window.location.search}`;
      const next = encodeURIComponent(safeNextPath(here, '/app/'));
      router.replace(`/auth/sign-in/?next=${next}`);
      return;
    }
    // Google (and any OAuth) signup skips the phone field — collect it before /app.
    if (profile && !profile.phoneE164) {
      const back = `${pathname}${typeof window === 'undefined' ? '' : window.location.search}`;
      router.replace(withNext('/auth/complete-profile/', back));
    }
  }, [pathname, profile, ready, router, supabaseConfigured, user]);

  if (!ready) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground">
        Checking your session…
      </div>
    );
  }

  if (supabaseConfigured && !user) {
    return null;
  }

  if (supabaseConfigured && profile && !profile.phoneE164) {
    return null;
  }

  return <>{children}</>;
}
