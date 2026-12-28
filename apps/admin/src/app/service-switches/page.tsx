'use client';

import { PageHeader, Notice } from '../../components/admin-ui';
import { ServiceSwitchesPanel } from '../../components/service-switches-panel';
import { useAdminStore } from '../../lib/admin-store';
import { FeatureSwitchesPanel } from '../../components/feature-switches-panel';

export default function ServiceSwitchesPage() {
  const { role } = useAdminStore();
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pilot"
        title="Service switches"
        description="A service that is off is hidden and takes no new requests. Requests already made carry on."
      />
      {role === 'super_admin' ? <><FeatureSwitchesPanel /><ServiceSwitchesPanel /></> : <Notice tone="warning">Only a super admin can open this page.</Notice>}
    </div>
  );
}
