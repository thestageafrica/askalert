'use client';

import { ThemeProvider, ToastProvider, type Theme } from '@askalert/ui';
import type { ReactNode } from 'react';
import { AuthProvider } from '../lib/auth/auth-provider';
import { PausedNotice } from './auth/paused-notice';
import { TwoFactorGate } from './auth/two-factor-gate';
import { ModeProvider } from '../lib/auth/mode-provider';
import { CatalogSyncProvider } from '../lib/catalog/catalog-sync';

export function Providers({
  children,
  defaultTheme = 'light',
}: {
  children: ReactNode;
  defaultTheme?: Theme;
}) {
  return (
    <ThemeProvider defaultTheme={defaultTheme}>
      <ToastProvider>
        <AuthProvider>
          <PausedNotice />
          <TwoFactorGate>
            <ModeProvider>
              <CatalogSyncProvider>{children}</CatalogSyncProvider>
            </ModeProvider>
          </TwoFactorGate>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
