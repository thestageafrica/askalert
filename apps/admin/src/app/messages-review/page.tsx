'use client';

import { PageHeader } from '../../components/admin-ui';
import { ModerationQueue } from '../../components/moderation-queue';
import { ModeratorCard } from '../../components/moderator-card';
import { useAdminStore } from '../../lib/admin-store';

export default function MessagesReviewPage() {
  const { role } = useAdminStore();
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trust and safety"
        title="Messages under review"
        description="Chat messages the checker would not clear on its own. Target: 15 minutes between 08:00 and 20:00 Lagos."
      />
      {role === 'super_admin' ? <ModeratorCard /> : null}
      <ModerationQueue />
    </div>
  );
}
