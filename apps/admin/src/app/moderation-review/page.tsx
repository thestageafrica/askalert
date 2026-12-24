'use client';

import { Notice, PageHeader } from '../../components/admin-ui';
import { ModerationReviewView } from '../../components/moderation-review-view';
import { useAdminStore } from '../../lib/admin-store';

export default function ModerationReviewPage() {
  const { role } = useAdminStore();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Trust and safety" title="Moderation review" description="Check what the message checker flagged before it is allowed to decide delivery." />
      {role === 'super_admin' || role === 'support' ? (
        <ModerationReviewView canConfirm={role === 'super_admin'} />
      ) : (
        <Notice tone="warning">Only support staff and super admins can open this page.</Notice>
      )}
    </div>
  );
}
