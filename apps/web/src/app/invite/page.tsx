import type { Metadata } from 'next';
import { Suspense } from 'react';
import { InviteLanding } from '../../components/public/invite-landing';

export const metadata: Metadata = { title: 'You are invited to AskAlert', robots: { index: false, follow: false } };

export default function InvitePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <InviteLanding />
    </Suspense>
  );
}
