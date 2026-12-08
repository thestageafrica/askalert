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

export type AuditRow = {
  id: string;
  actor: string;
  action: string;
  tableName: string;
  recordId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
};


type OpsStore = {
  users: AdminUserRow[];
  audit: AuditRow[];
  loading: boolean;
  loadError: string | null;
  refresh: () => Promise<void>;
  setUserRoleStatus: (input: {
    userId: string;
    role: string;
    status: string;
    reason: string;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  inviteStaff: (input: {
    email: string;
    role: string;
    note?: string;
  }) => Promise<{ ok: true; id?: string } | { ok: false; error: string }>;
};

const OpsStoreContext = createContext<OpsStore | null>(null);

export function OpsStoreProvider({ children }: { children: ReactNode }) {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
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
      const [userRes, auditRes] = await Promise.all([
        adminRpc<Array<Record<string, unknown>>>(client, 'admin_list_users', { p_query: '' }),
        adminRpc<Array<Record<string, unknown>>>(client, 'admin_list_audit', {
          p_action: null,
          p_table_name: null,
          p_limit: 100,
        }),
      ]);
      if (userRes.error) {
        setLoadError(userRes.error.message);
      } else {
        setUsers(
          (userRes.data ?? []).map((row) => ({
            userId: String(row.user_id),
            email: String(row.email ?? ''),
            displayName: String(row.display_name ?? ''),
            phoneE164: String(row.phone_e164 ?? ''),
            roles: (row.roles as string[]) ?? [],
            createdAt: String(row.created_at ?? ''),
            vendorState: (row.vendor_state as string | null) ?? null,
          })),
        );
      }
      if (!auditRes.error) {
        setAudit(
          (auditRes.data ?? []).map((row) => ({
            id: String(row.id),
            actor: String(row.actor ?? ''),
            action: String(row.action ?? ''),
            tableName: String(row.table_name ?? ''),
            recordId: (row.record_id as string | null) ?? null,
            payload: (row.payload as Record<string, unknown>) ?? {},
            createdAt: String(row.created_at ?? ''),
          })),
        );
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

  const inviteStaff = useCallback<OpsStore['inviteStaff']>(async (input) => {
    const client = adminBrowserClient();
    if (!client) {
      return { ok: false, error: 'No database connection.' };
    }
    const { data, error } = await adminRpc(client, 'admin_invite_staff', {
      p_email: input.email,
      p_role: input.role,
      p_note: input.note ?? '',
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    await refresh();
    return { ok: true, id: String(data) };
  }, [refresh]);

  const value = useMemo(
    () => ({
      users,
      audit,
      loading,
      loadError,
      refresh,
      setUserRoleStatus,
      inviteStaff,
    }),
    [audit, inviteStaff, loadError, loading, refresh, setUserRoleStatus, users],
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
