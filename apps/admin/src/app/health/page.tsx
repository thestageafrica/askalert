'use client';

import { BackgroundLoad } from '../../components/background-load';
import { HealthAreas } from '../../components/ops/health-areas';
import { PartGuard } from '../../components/ops/health-part';
import { HealthView } from '../../components/ops/health-view';
import { PlacesUsagePanel } from '../../components/ops/places-usage';
import { UndeliveredWhatsApp } from '../../components/ops/undelivered-whatsapp';
import { WindowReminderPanel } from '../../components/window-reminder-panel';
import { SectionTabs } from '../../components/section-tabs';

export default function HealthPage() {
  return (
    <SectionTabs
      label="Health sections"
      sections={[
        { id: 'areas', label: 'Areas', content: <PartGuard><HealthAreas /></PartGuard> },
        { id: 'whatsapp', label: 'WhatsApp not delivered', content: <PartGuard><UndeliveredWhatsApp /></PartGuard> },
        { id: 'window', label: 'WhatsApp window', content: <PartGuard><WindowReminderPanel /></PartGuard> },
        { id: 'places', label: 'Google Places', content: <PartGuard><PlacesUsagePanel /></PartGuard> },
        { id: 'load', label: 'Background jobs and load', content: <PartGuard><BackgroundLoad /></PartGuard> },
        { id: 'watchdogs', label: 'Watchdogs and runbooks', content: <PartGuard><HealthView /></PartGuard> },
      ]}
    />
  );
}
