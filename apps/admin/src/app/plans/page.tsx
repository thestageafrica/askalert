'use client';

import { CreditPacksPanel } from '../../components/credit-packs-panel';
import { PlansAdminView } from '../../components/plans-admin-view';

export default function PlansPage() {
  return (
    <div className="space-y-6">
      <PlansAdminView />
      <CreditPacksPanel />
    </div>
  );
}
