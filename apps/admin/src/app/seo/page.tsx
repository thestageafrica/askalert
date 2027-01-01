'use client';

import { PageHeader } from '../../components/admin-ui';
import { SiteSeoPanel } from '../../components/site-seo-panel';

export default function SeoPage() {
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Website" title="SEO" description="How AskAlert looks on Google, Bing and in shared links." />
      <SiteSeoPanel />
    </div>
  );
}
