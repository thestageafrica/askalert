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

const SEED_USERS: AdminUserRow[] = [
  {
    userId: 'user_demo_1',
    email: 'chioma@example.com',
    displayName: 'Chioma Events',
    phoneE164: '+2348011111111',
    roles: ['buyer', 'vendor'],
    createdAt: new Date(Date.now() - 86400_000 * 12).toISOString(),
  },
  {
    userId: 'user_demo_2',
    email: 'host@example.com',
    displayName: 'Lagos Nest Host',
    phoneE164: '+2348022222222',
    roles: ['buyer', 'vendor'],
    createdAt: new Date(Date.now() - 86400_000 * 5).toISOString(),
  },
];

const SEED_AUDIT: AuditRow[] = [
  {
    id: 'aud_1',
    actor: 'ops@askalert.com',
    action: 'admin.invite',
    tableName: 'admin_invitations',
    recordId: 'inv_1',
    payload: { email: 'ops@askalert.com', role: 'admin_operations' },
    createdAt: new Date(Date.now() - 86400_000).toISOString(),
  },
];

type OpsStore = {
  users: AdminUserRow[];
  audit: AuditRow[];
  loading: boolean;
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
  const [users, setUsers] = useState<AdminUserRow[]>(SEED_USERS);
  const [audit, setAudit] = useState<AuditRow[]>(SEED_AUDIT);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) {
      return;
    }
    setLoading(true);
    try {
      const [userRes, auditRes] = await Promise.all([
        adminRpc<Array<Record<string, unknown>>>(client, 'admin_list_users', { p_query: '' }),
        adminRpc<Array<Record<string, unknown>>>(client, 'admin_list_audit', {
          p_action: null,
          p_table_name: null,
          p_limit: 100,
        }),
      ]);
      if (!userRes.error && userRes.data && userRes.data.length > 0) {
        setUsers(
          userRes.data.map((row) => ({
            userId: String(row.user_id),
            email: String(row.email ?? ''),
            displayName: String(row.display_name ?? ''),
            phoneE164: String(row.phone_e164 ?? ''),
            roles: (row.roles as string[]) ?? [],
            createdAt: String(row.created_at ?? ''),
          })),
        );
      }
      if (!auditRes.error && auditRes.data && auditRes.data.length > 0) {
        setAudit(
          auditRes.data.map((row) => ({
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
    if (client) {
      const { error } = await adminRpc(client, 'admin_set_user_role_status', {
        p_user_id: input.userId,
        p_role: input.role,
        p_status: input.status,
        p_reason: input.reason,
      });
      if (!error) {
        await refresh();
        return { ok: true };
      }
    }
    setUsers((current) =>
      current.map((user) =>
        user.userId === input.userId
          ? {
              ...user,
              roles:
                input.status === 'suspended'
                  ? user.roles.filter((role) => role !== input.role)
                  : Array.from(new Set([...user.roles, input.role])),
            }
          : user,
      ),
    );
    setAudit((current) => [
      {
        id: `aud_${Date.now()}`,
        actor: 'local-admin',
        action: 'user.role_status',
        tableName: 'user_roles',
        recordId: input.userId,
        payload: input,
        createdAt: new Date().toISOString(),
      },
      ...current,
    ]);
    return { ok: true };
  }, [refresh]);

  const inviteStaff = useCallback<OpsStore['inviteStaff']>(async (input) => {
    const client = adminBrowserClient();
    if (client) {
      const { data, error } = await adminRpc(client, 'admin_invite_staff', {
        p_email: input.email,
        p_role: input.role,
        p_note: input.note ?? '',
      });
      if (!error) {
        await refresh();
        return { ok: true, id: String(data) };
      }
      return { ok: false, error: error.message };
    }
    setAudit((current) => [
      {
        id: `aud_${Date.now()}`,
        actor: 'local-admin',
        action: 'admin.invite',
        tableName: 'admin_invitations',
        recordId: `inv_${Date.now()}`,
        payload: input,
        createdAt: new Date().toISOString(),
      },
      ...current,
    ]);
    return { ok: true, id: `inv_${Date.now()}` };
  }, [refresh]);

  const value = useMemo(
    () => ({
      users,
      audit,
      loading,
      refresh,
      setUserRoleStatus,
      inviteStaff,
    }),
    [audit, inviteStaff, loading, refresh, setUserRoleStatus, users],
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
