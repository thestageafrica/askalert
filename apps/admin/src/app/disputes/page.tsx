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
import { TabStrip } from '../../components/section-tabs';
import { useMenuCounts } from '../../components/menu-counts';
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
  const { counts } = useMenuCounts();
  return (
    <div className="space-y-5">
      {inboxOnly ? null : <TabStrip label="Desks" idBase="desk" value={tab} onChange={(id) => setTab(id === 'inbox' ? '' : id)} tabs={TABS.map((t) => ({ id: t.value, label: t.label, count: counts.disputes[t.value] ?? 0 }))} />}
      <div role="tabpanel" id={`desk-panel-${tab}`} aria-labelledby={`desk-tab-${tab}`}>
      {tab === 'inbox' ? <SupportInboxDesk /> : null}
      {tab === 'issues' ? <BookingDisputesDesk /> : null}
      {tab === 'claims' ? <ClaimsDesk /> : null}
      {tab === 'money' ? <MoneyReviewsDesk /> : null}
      {tab === 'visits' ? <VisitCasesDesk /> : null}
      {tab === 'appeals' ? <BookingAppealsDesk /> : null}
      {tab === 'chat-reports' ? <ChatReportsDesk /> : null}
      {tab === 'mistakes' ? <MistakeReportsDesk /> : null}
      </div>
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
