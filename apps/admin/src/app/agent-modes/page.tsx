'use client';

import { PageHeader, Notice } from '../../components/admin-ui';
import { AgentModesPanel } from '../../components/agent-modes-panel';
import { useAdminStore } from '../../lib/admin-store';

export default function AgentModesPage() {
  const { role } = useAdminStore();
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pilot"
        title="Agent modes"
        description="The pilot runs Match and Relay only. Assist and Autopilot stay off."
      />
      {role === 'super_admin' ? <AgentModesPanel /> : <Notice tone="warning">Only a super admin can open this page.</Notice>}
    </div>
  );
}
