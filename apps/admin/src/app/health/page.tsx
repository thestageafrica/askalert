'use client';

import { HealthAreas } from '../../components/ops/health-areas';
import { HealthView } from '../../components/ops/health-view';
import { PlacesUsagePanel } from '../../components/ops/places-usage';
import { UndeliveredWhatsApp } from '../../components/ops/undelivered-whatsapp';
import { SectionTabs } from '../../components/section-tabs';

export default function HealthPage() {
  return (
    <SectionTabs
      label="Health sections"
      sections={[
        { id: 'areas', label: 'Areas', content: <HealthAreas /> },
        { id: 'whatsapp', label: 'WhatsApp not delivered', content: <UndeliveredWhatsApp /> },
        { id: 'places', label: 'Google Places', content: <PlacesUsagePanel /> },
        { id: 'watchdogs', label: 'Watchdogs and runbooks', content: <HealthView /> },
      ]}
    />
  );
}
