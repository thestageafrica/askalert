'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { LoadingRows, Notice, PageHeader } from '../../components/admin-ui';
import { ChatViewAudit, ChatViewer } from '../../components/chat-viewer';
import { useAdminStore } from '../../lib/admin-store';

function ChatViewerContent() {
  const search = useSearchParams();
  const { role } = useAdminStore();
  if (role !== 'super_admin' && role !== 'support') {
    return <Notice tone="warning">Only support staff and super admins can open this page.</Notice>;
  }
  return (
    <>
      <ChatViewer initialConversation={search.get('conversation') ?? ''} initialReason={search.get('reason')} caseId={search.get('case')} />
      {role === 'super_admin' ? <ChatViewAudit /> : null}
    </>
  );
}

export default function ChatViewerPage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Trust and safety" title="Chat viewer" description="Read one buyer and vendor chat when a report, dispute, flag or ticket needs it." />
      <Suspense fallback={<LoadingRows rows={3} label="Loading" />}>
        <ChatViewerContent />
      </Suspense>
    </div>
  );
}
