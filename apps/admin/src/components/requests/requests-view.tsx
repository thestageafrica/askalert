'use client';

import { useAdminStore } from '../../lib/admin-store';
import { can } from '../../lib/permissions';
import { PageHeader } from '../admin-ui';
import { useMenuCounts } from '../menu-counts';
import { SectionTabs, type PageSection } from '../section-tabs';
import { MatchQueue } from './match-queue';
import { RequestQueue } from './request-queue';

export function RequestsView() {
  const { role } = useAdminStore();
  const { counts } = useMenuCounts();
  const sections: PageSection[] = [
    { id: 'all', label: 'All requests', content: <RequestQueue /> },
    ...(can(role, 'admin_send_match') ? [{ id: 'match', label: 'Needs a match', count: counts.disputes.match, content: <MatchQueue /> }] : []),
  ];
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Operations" title="Requests" description="Every ask from the app and from WhatsApp. Buyers show as the last four digits only." />
      <SectionTabs label="Requests" sections={sections} />
    </div>
  );
}
