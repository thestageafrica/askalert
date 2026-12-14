'use client';

import { Suspense } from 'react';
import type { SupportMode } from '../../lib/app/support-remote';
import { SupportCentreView } from './support-centre-view';

export function SupportPage({ mode }: { mode: SupportMode }) {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />}>
      <SupportCentreView mode={mode} />
    </Suspense>
  );
}
