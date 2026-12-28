'use client';

import type { ReactNode } from 'react';
import { useAdminStore } from '../lib/admin-store';
import { askWho, can, type AdminAction } from '../lib/permissions';

/** Leaves its buttons switched off, with a line saying who to ask, for a role the server would refuse. */
export function Gate({ rpc, children }: { rpc: AdminAction; children: ReactNode }) {
  const { role } = useAdminStore();
  if (can(role, rpc)) return <>{children}</>;
  return (
    <>
      <fieldset disabled className="contents">
        {children}
      </fieldset>
      <span className="text-xs font-semibold text-muted-foreground">{askWho(rpc, role)}</span>
    </>
  );
}
