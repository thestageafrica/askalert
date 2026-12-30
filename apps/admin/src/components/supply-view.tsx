'use client';

import { useAdminStore } from '../lib/admin-store';
import { can } from '../lib/permissions';
import { PageHeader } from './admin-ui';
import { SectionTabs, type PageSection } from './section-tabs';
import { DemandBoard, RecruitTasks } from './supply/demand';
import { InviteLinks, Sources } from './supply/invites';
import { Prospects } from './supply/prospects';
import { Recruiters } from './supply/recruiters';
import { PlacesResearch } from './supply/research';
import { SupplyReport } from './supply/report';

/** Finding vendors. Contact details are for operations and super admin; the numbers are for all staff. */
export function SupplyView() {
  const { role } = useAdminStore();
  const works = can(role, 'admin_save_prospect');
  const sees = role !== 'finance';
  const sections: PageSection[] = [
    ...(sees ? [
      { id: 'demand', label: 'Where buyers wait', content: <DemandBoard /> },
      { id: 'tasks', label: 'Tasks', content: <RecruitTasks /> },
    ] : []),
    ...(works ? [
      { id: 'prospects', label: 'Prospects', content: <Prospects /> },
      { id: 'links', label: 'Invite links', content: <InviteLinks /> },
      { id: 'google', label: 'Search Google', content: <PlacesResearch /> },
    ] : []),
    ...(works || can(role, 'admin_recruiter_pay') ? [{ id: 'recruiters', label: 'Recruiters', content: <Recruiters /> }] : []),
    { id: 'report', label: 'Report', content: <SupplyReport /> },
    { id: 'sources', label: 'Sources', content: <Sources /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Growth" title="Finding vendors" description="Where buyers wait, the people we would like as vendors, the links that bring them, and how far they get. Nothing on this page sends a message." />
      <SectionTabs label="Finding vendors" sections={sections} />
    </div>
  );
}
