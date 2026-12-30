'use client';

import { PageHeader, Notice } from '../../components/admin-ui';
import { ServiceSwitchesPanel } from '../../components/service-switches-panel';
import { useAdminStore } from '../../lib/admin-store';
import Link from 'next/link';

export default function ServiceSwitchesPage() {
  const { role } = useAdminStore();
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pilot"
        title="Service switches"
        description="A service that is off is hidden and takes no new requests. Requests already made carry on."
      />
      <p className="text-sm">Looking for a feature, such as paying in parts or credit packs? It is under <Link className="font-bold underline" href="/settings/?tab=features">Settings, Features</Link>.</p>
      {role === 'super_admin' ? <ServiceSwitchesPanel /> : <Notice tone="warning">Only a super admin can open this page.</Notice>}
    </div>
  );
}
