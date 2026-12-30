'use client';

import { RecordPayments } from '../../components/payments/payment-links';
import { RecordCode, RecordPeople } from '../../components/record-code';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { paymentHref } from '../../lib/payment-links';
import { Button, Input } from '@askalert/ui';
import { useAdminStore } from '../../lib/admin-store';
import { useOpsStore } from '../../lib/ops-store';
import { canViewAuditLog } from '../../lib/roles';
import { payoutAuditText } from '../../lib/payout-handling';
import { staffReadText } from '../../lib/staff-reads';
import { maskedPayload } from '../../lib/staff-admin';

export default function AuditPage() {
  const { audit, users } = useOpsStore();
  const { role } = useAdminStore();
  const [action, setAction] = useState('');
  const [tableName, setTableName] = useState('');
  const [record, setRecord] = useState('');
  useEffect(() => {
    setRecord(new URLSearchParams(window.location.search).get('record') ?? '');
  }, []);

  const filtered = useMemo(() => {
    return audit.filter((row) => {
      if (action && !row.action.toLowerCase().includes(action.toLowerCase())) {
        return false;
      }
      if (tableName && row.tableName !== tableName) {
        return false;
      }
      if (record && row.recordId !== record) {
        return false;
      }
      return true;
    });
  }, [action, audit, record, tableName]);

  if (!canViewAuditLog(role)) {
    return (
      <p className="rounded-2xl border border-border bg-card p-4 text-sm">
        Your role cannot view the audit log.
      </p>
    );
  }

  const nameOf = (userId: string) => users.find((u) => u.userId === userId)?.displayName || undefined;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Audit log</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Every admin invite, vendor review and user status change, and each time staff open personal data.
        </p>
      </div>
      {record ? (
        <p className="text-sm">
          Showing entries for one record. <button type="button" className="min-h-11 font-bold underline" onClick={() => setRecord('')}>Show all</button>
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Filter action"
          value={action}
          onChange={(event) => setAction(event.target.value)}
          placeholder="vendor.approve"
        />
        <Input
          label="Filter table"
          value={tableName}
          onChange={(event) => setTableName(event.target.value)}
          placeholder="vendor_profiles"
        />
      </div>
      <ul className="space-y-3">
        {filtered.map((row) => (
          <li
            key={row.id}
            className="rounded-[1.25rem] border border-border/70 bg-card p-4 text-sm shadow-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-extrabold text-foreground">{row.action}</p>
              <p className="text-xs text-muted-foreground">
                {new Date(row.createdAt).toLocaleString('en-NG')}
              </p>
            </div>
            {staffReadText(row, nameOf) ? <p className="mt-1 font-semibold text-foreground">{staffReadText(row, nameOf)}</p> : null}
            {payoutAuditText(row, nameOf) ? <p className="mt-1 font-semibold text-foreground">{payoutAuditText(row, nameOf)}</p> : null}
            {row.tableName === 'payments' && row.recordId ? (
              <Link href={paymentHref(row.recordId)} className="inline-flex min-h-11 items-center font-bold underline">Open the payment</Link>
            ) : row.tableName === 'payouts' ? (
              <RecordPayments kind="payout" id={row.recordId} />
            ) : row.tableName === 'refunds' ? (
              <RecordPayments kind="refund" id={row.recordId} />
            ) : row.tableName === 'refund_attempts' ? (
              <RecordPayments kind="refund_attempt" id={row.recordId} />
            ) : null}
            <p className="mt-1 text-muted-foreground">
              {row.actor} <RecordPeople id={row.actor} /> · {row.tableName}
              {row.recordId ? ` · ${row.recordId}` : ''} <RecordCode id={row.recordId} /> <RecordPeople id={row.recordId} />
            </p>
            <pre className="mt-2 overflow-x-auto rounded-xl bg-surface-subtle p-2 text-xs">
              {JSON.stringify(maskedPayload(row.action, row.payload), null, 2)}
            </pre>
          </li>
        ))}
      </ul>
      <Button href="/" variant="secondary">
        Back to dashboard
      </Button>
    </div>
  );
}
