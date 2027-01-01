'use client';

import { Suspense } from 'react';
import { LoadingRows } from '../../components/admin-ui';
import { AuditView } from '../../components/audit-view';
import { useAdminStore } from '../../lib/admin-store';
import { canViewAuditLog } from '../../lib/roles';

export default function AuditPage() {
  const { role } = useAdminStore();
  if (!canViewAuditLog(role)) {
    return <p className="rounded-2xl border border-border bg-card p-4 text-sm">Your role cannot view the audit log.</p>;
  }
  return <Suspense fallback={<LoadingRows rows={5} />}><AuditView /></Suspense>;
}
