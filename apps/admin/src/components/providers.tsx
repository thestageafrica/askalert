'use client';

import { ThemeProvider, ToastProvider, type Theme } from '@askalert/ui';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { AdminAuthProvider } from '../lib/admin-auth';
import { AdminStoreProvider } from '../lib/admin-store';
import { BillingAdminProvider } from '../lib/billing-admin-store';
import { CatalogAdminProvider } from '../lib/catalog-admin-store';
import { GeoAdminProvider } from '../lib/geo-admin-store';
import { OpsStoreProvider } from '../lib/ops-store';
import { SitePagesAdminProvider } from '../lib/site-pages-admin-store';
import { AdminShell } from './admin-shell';
import { RequireAdminAuth } from './require-admin-auth';

function isAuthRoute(pathname: string | null) {
  if (!pathname) {
    return false;
  }
  return ['/sign-in', '/accept-invite'].some((route) => pathname === route || pathname.startsWith(`${route}/`));
}

export function Providers({
  children,
  defaultTheme = 'system',
}: {
  children: ReactNode;
  defaultTheme?: Theme;
}) {
  const pathname = usePathname();
  const authRoute = isAuthRoute(pathname);

  return (
    <ThemeProvider defaultTheme={defaultTheme}>
      <ToastProvider>
        <AdminAuthProvider>
          {authRoute ? (
            children
          ) : (
            <RequireAdminAuth>
              <AdminStoreProvider>
                <CatalogAdminProvider>
                  <GeoAdminProvider>
                    <BillingAdminProvider>
                      <OpsStoreProvider>
                        <SitePagesAdminProvider>
                          <AdminShell>{children}</AdminShell>
                        </SitePagesAdminProvider>
                      </OpsStoreProvider>
                    </BillingAdminProvider>
                  </GeoAdminProvider>
                </CatalogAdminProvider>
              </AdminStoreProvider>
            </RequireAdminAuth>
          )}
        </AdminAuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
