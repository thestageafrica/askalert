'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';

export type AdminUserRow = {
  userId: string;
  email: string;
  displayName: string;
  phoneE164: string;
  roles: string[];
  createdAt: string;
  vendorState: string | null;
};


type OpsStore = {
  users: AdminUserRow[];
  loading: boolean;
  loadError: string | null;
  refresh: () => Promise<void>;
  setUserRoleStatus: (input: {
    userId: string;
    role: string;
    status: string;
    reason: string;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
};

const userRow = (row: Record<string, unknown>): AdminUserRow => ({
  userId: String(row.user_id),
  email: String(row.email ?? ''),
  displayName: String(row.display_name ?? ''),
  phoneE164: String(row.phone_e164 ?? ''),
  roles: (row.roles as string[]) ?? [],
  createdAt: String(row.created_at ?? ''),
  vendorState: (row.vendor_state as string | null) ?? null,
});

/** The store keeps the newest 100 people. This looks among everybody: a name, email, phone, or any ID. */
export async function searchUsers(query: string): Promise<AdminUserRow[]> {
  const client = adminBrowserClient();
  if (!client) return [];
  const { data, error } = await adminRpc<Array<Record<string, unknown>>>(client, 'admin_list_users', { p_query: query });
  return error ? [] : (data ?? []).map(userRow);
}

const OpsStoreContext = createContext<OpsStore | null>(null);

export function OpsStoreProvider({ children }: { children: ReactNode }) {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) {
      setLoadError('No Supabase connection — check environment variables.');
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const userRes = await adminRpc<Array<Record<string, unknown>>>(client, 'admin_list_users', { p_query: '' });
      if (userRes.error) {
        setLoadError(userRes.error.message);
      } else {
        setUsers((userRes.data ?? []).map(userRow));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setUserRoleStatus = useCallback<OpsStore['setUserRoleStatus']>(async (input) => {
    if (!input.reason.trim()) {
      return { ok: false, error: 'Reason is required.' };
    }
    const client = adminBrowserClient();
    if (!client) {
      return { ok: false, error: 'No database connection.' };
    }
    const { error } = await adminRpc(client, 'admin_set_user_role_status', {
      p_user_id: input.userId,
      p_role: input.role,
      p_status: input.status,
      p_reason: input.reason,
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    await refresh();
    return { ok: true };
  }, [refresh]);

  const value = useMemo(
    () => ({
      users,
      loading,
      loadError,
      refresh,
      setUserRoleStatus,
    }),
    [loadError, loading, refresh, setUserRoleStatus, users],
  );

  return <OpsStoreContext.Provider value={value}>{children}</OpsStoreContext.Provider>;
}

export function useOpsStore() {
  const ctx = useContext(OpsStoreContext);
  if (!ctx) {
    throw new Error('useOpsStore must be used within OpsStoreProvider');
  }
  return ctx;
}
