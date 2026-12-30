'use client';

import { useAdminStore } from '../lib/admin-store';
import { can } from '../lib/permissions';
import { PageHeader } from './admin-ui';
import { SectionTabs, type PageSection } from './section-tabs';
import { InviteLinks, Sources } from './supply/invites';
import { Prospects } from './supply/prospects';
import { SupplyReport } from './supply/report';

/** Finding vendors. Contact details are for operations and super admin; the numbers are for all staff. */
export function SupplyView() {
  const { role } = useAdminStore();
  const works = can(role, 'admin_save_prospect');
  const sections: PageSection[] = [
    ...(works ? [
      { id: 'prospects', label: 'Prospects', content: <Prospects /> },
      { id: 'links', label: 'Invite links', content: <InviteLinks /> },
    ] : []),
    { id: 'report', label: 'Report', content: <SupplyReport /> },
    { id: 'sources', label: 'Sources', content: <Sources /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Growth" title="Finding vendors" description="People we would like as vendors, the links that bring them, and how far they get. Nothing on this page sends a message." />
      <SectionTabs label="Finding vendors" sections={sections} />
    </div>
  );
}
