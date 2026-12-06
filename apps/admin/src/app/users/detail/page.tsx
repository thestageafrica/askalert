'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@askalert/ui';
import { UserDetailPage } from '../../../components/user-detail';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function UserDetailInner() {
  const search = useSearchParams();
  const id = search.get('id')?.trim() ?? '';

  if (!UUID.test(id)) {
    return (
      <div className="space-y-4">
        <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          This link has no user id in it. Pick someone from the Users list.
        </p>
        <Button href="/users/" variant="secondary">
          Back to users
        </Button>
      </div>
    );
  }

  return <UserDetailPage userId={id} />;
}

export default function UsersDetailRoute() {
  return (
    <Suspense
      fallback={
        <div
          className="h-40 animate-pulse rounded-2xl border border-border bg-card-muted"
          aria-busy="true"
          aria-label="Loading user"
        />
      }
    >
      <UserDetailInner />
    </Suspense>
  );
}