'use client';

import { Suspense } from 'react';
import { VisitCasesDesk } from '../../components/payments/visit-cases-desk';
import { BookingAppealsDesk } from '../../components/payments/booking-appeals-desk';
import { BookingDisputesDesk } from '../../components/payments/booking-disputes-desk';
import { MoneyReviewsDesk } from '../../components/payments/money-reviews-desk';
import { ClaimsDesk } from '../../components/payments/claims-desk';
import { ChatReportsDesk } from '../../components/support/chat-reports-desk';
import { MistakeReportsDesk } from '../../components/support/mistake-reports-desk';
import { SupportInboxDesk } from '../../components/support/support-inbox-desk';
import { LoadingRows } from '../../components/admin-ui';
import { cn } from '@askalert/ui';
import { useUrlFilter } from '../../components/url-filters';
import { useAdminStore } from '../../lib/admin-store';

const TABS = [
  { value: 'inbox', label: 'Inbox' },
  { value: 'issues', label: 'Booking issues' },
  { value: 'claims', label: 'Claims' },
  { value: 'money', label: 'Money reviews' },
  { value: 'visits', label: 'Visit cases' },
  { value: 'appeals', label: 'Appeals' },
  { value: 'chat-reports', label: 'Chat reports' },
  { value: 'mistakes', label: 'Mistake reports' },
] as const;
type Tab = (typeof TABS)[number]['value'];

function Desks() {
  const [raw, setTab] = useUrlFilter('tab');
  // Finance reads support messages about money. The other desks refuse that role.
  const inboxOnly = useAdminStore().role === 'finance';
  const tab: Tab = !inboxOnly && TABS.some((t) => t.value === raw) ? (raw as Tab) : 'inbox';
  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Desks" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 aa-scroll">
        {(inboxOnly ? [] : TABS).map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value === 'inbox' ? '' : t.value)}
            className={cn(
              'inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
              tab === t.value ? 'border-orange-400/40 bg-orange-500 text-navy-900' : 'border-border bg-card hover:bg-surface-subtle',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'inbox' ? <SupportInboxDesk /> : null}
      {tab === 'issues' ? <BookingDisputesDesk /> : null}
      {tab === 'claims' ? <ClaimsDesk /> : null}
      {tab === 'money' ? <MoneyReviewsDesk /> : null}
      {tab === 'visits' ? <VisitCasesDesk /> : null}
      {tab === 'appeals' ? <BookingAppealsDesk /> : null}
      {tab === 'chat-reports' ? <ChatReportsDesk /> : null}
      {tab === 'mistakes' ? <MistakeReportsDesk /> : null}
    </div>
  );
}

export default function DisputesPage() {
  return (
    <Suspense fallback={<LoadingRows rows={3} />}>
      <Desks />
    </Suspense>
  );
}
