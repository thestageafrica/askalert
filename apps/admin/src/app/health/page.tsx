'use client';

import { HealthAreas } from '../../components/ops/health-areas';
import { HealthView } from '../../components/ops/health-view';
import { UndeliveredWhatsApp } from '../../components/ops/undelivered-whatsapp';

export default function HealthPage() {
  return (
    <div className="space-y-8">
      <HealthAreas />
      <UndeliveredWhatsApp />
      <HealthView />
    </div>
  );
}
