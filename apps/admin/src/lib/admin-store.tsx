'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAdminAuth } from './admin-auth';
import type { AdminRole } from './roles';

type AdminStore = {
  role: AdminRole;
  setRole: (role: AdminRole) => void;
};

const AdminStoreContext = createContext<AdminStore | null>(null);

/** Holds the signed-in admin's role. Catalog and geography have their own providers. */
export function AdminStoreProvider({ children }: { children: ReactNode }) {
  const { role: authRole, supabaseConfigured } = useAdminAuth();
  const [role, setRole] = useState<AdminRole>('super_admin');

  useEffect(() => {
    if (supabaseConfigured && authRole) {
      setRole(authRole);
    }
  }, [authRole, supabaseConfigured]);

  const value = useMemo<AdminStore>(() => ({ role, setRole }), [role]);

  return <AdminStoreContext.Provider value={value}>{children}</AdminStoreContext.Provider>;
}

export function useAdminStore(): AdminStore {
  const store = useContext(AdminStoreContext);
  if (!store) {
    throw new Error('useAdminStore must be used inside AdminStoreProvider.');
  }
  return store;
}
