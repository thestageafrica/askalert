'use client';

import { useCallback, useState } from 'react';
import { VisitPhotoLog } from '../../components/visit-photo-log';
import { VisitPhotoReportsDesk } from '../../components/visit-photo-panels';
import { PageHeader, StatGrid, StatTile } from '../../components/admin-ui';

export default function VisitPhotosPage() {
  const [counts, setCounts] = useState<{ waiting: number; reports: number } | null>(null);
  const onCounts = useCallback((c: { waiting: number; reports: number }) => setCounts(c), []);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trust and safety"
        title="Visit photos"
        description="Check who vendors send to a visit. Approve or refuse photos, review reports and look up the photo log."
      />
      <StatGrid className="lg:grid-cols-3">
        <StatTile label="Waiting to be shown" value={counts?.waiting ?? 0} loading={counts === null} tone={counts?.waiting ? 'warning' : 'neutral'} />
        <StatTile label="Reported: not the person" value={counts?.reports ?? 0} loading={counts === null} tone={counts?.reports ? 'danger' : 'neutral'} />
        <StatTile label="Every photo view" value="Recorded" hint="Staff views are audited" tone="info" />
      </StatGrid>
      <nav aria-label="On this page" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 aa-scroll">
        {[
          ['#waiting', 'Waiting'],
          ['#reports', 'Reports'],
          ['#override', 'Override'],
          ['#photo-log', 'Photo log'],
        ].map(([href, label]) => (
          <a
            key={href}
            href={href}
            className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-border bg-card px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            {label}
          </a>
        ))}
      </nav>
      <VisitPhotoReportsDesk onCounts={onCounts} />
      <VisitPhotoLog />
    </div>
  );
}
