'use client';

import { PERSON_ID_WORDS as W } from '@askalert/core';
import { RecordCode } from '../../components/record-code';
import { useEffect, useMemo, useState } from 'react';
import { useAdminStore } from '../../lib/admin-store';
import { searchUsers, useOpsStore, type AdminUserRow } from '../../lib/ops-store';
import { canManageUsers } from '../../lib/roles';
import { statusLabel } from '../../lib/status-tone';
import {
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  FilterChips,
  LoadingRows,
  Notice,
  PageHeader,
  SearchField,
  StatGrid,
  StatTile,
  StatusBadge,
  type Column,
} from '../../components/admin-ui';

type Group = 'all' | 'buyer' | 'vendor' | 'staff';

const isStaff = (u: AdminUserRow) => u.roles.some((r) => r.startsWith('admin'));
const matchesGroup = (u: AdminUserRow, g: Group) =>
  g === 'all' ? true : g === 'staff' ? isStaff(u) : u.roles.includes(g);

const maskPhone = (phone: string) => (phone ? `••• ${phone.slice(-4)}` : 'No phone');

const COLUMNS: ReadonlyArray<Column<AdminUserRow>> = [
  {
    key: 'name',
    header: 'User',
    primary: true,
    cell: (u) => (
      <span className="flex flex-col">
        <span>{u.displayName || u.email || u.userId.slice(0, 8)}</span>
        {u.displayName && u.email ? <span className="break-all text-xs font-normal text-muted-foreground">{u.email}</span> : null}
      </span>
    ),
  },
  { key: 'id', header: W.staffUser, cell: (u) => <RecordCode id={u.userId} className="text-xs text-foreground" /> },
  {
    key: 'roles',
    header: 'Roles',
    cell: (u) =>
      u.roles.length === 0 ? (
        <span className="text-muted-foreground">No roles</span>
      ) : (
        <span className="flex flex-wrap gap-1">
          {u.roles.map((r) => (
            <StatusBadge key={r} tone={r.startsWith('admin') ? 'info' : 'neutral'}>
              {statusLabel(r.replace('admin_', ''))}
            </StatusBadge>
          ))}
        </span>
      ),
  },
  {
    key: 'vendor',
    header: 'Vendor',
    cell: (u) => (u.vendorState && u.vendorState !== 'none' ? <StatusBadge status={u.vendorState} /> : <span className="text-muted-foreground">—</span>),
  },
  { key: 'phone', header: 'Phone', hideOnMobile: true, cell: (u) => <span className="font-mono text-xs">{maskPhone(u.phoneE164)}</span> },
  {
    key: 'joined',
    header: 'Joined',
    cell: (u) => <span className="text-xs text-muted-foreground">{u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-NG') : '—'}</span>,
  },
];

export default function UsersPage() {
  const { users, loading, loadError } = useOpsStore();
  const { role } = useAdminStore();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<Group>('all');
  const canManage = canManageUsers(role);
  const [found, setFound] = useState<{ query: string; rows: AdminUserRow[] }>({ query: '', rows: [] });
  const typed = query.trim();
  // The page holds the newest people. Anybody else comes from the server, a moment after typing stops.
  useEffect(() => {
    if (typed.length < 3) return;
    let live = true;
    const timer = setTimeout(() => void searchUsers(typed).then((rows) => live && setFound({ query: typed, rows })), 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [typed]);

  const filtered = useMemo(() => {
    const q = typed.toLowerCase();
    const more = found.query === typed ? found.rows : [];
    const isMore = new Set(more.map((u) => u.userId));
    const known = new Set(users.map((u) => u.userId));
    return [...users, ...more.filter((u) => !known.has(u.userId))].filter(
      (user) =>
        matchesGroup(user, group) &&
        (!q ||
          user.email.toLowerCase().includes(q) ||
          user.displayName.toLowerCase().includes(q) ||
          user.phoneE164.toLowerCase().includes(q) ||
          isMore.has(user.userId)),
    );
  }, [found, group, typed, users]);

  const count = (g: Group) => users.filter((u) => matchesGroup(u, g)).length;
  const active = query !== '' || group !== 'all';

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="People"
        title="Users"
        description="Search profiles, roles and suspend with a required reason."
      />
      <StatGrid>
        <StatTile label="Users" value={users.length} loading={loading} />
        <StatTile label="Buyers" value={count('buyer')} loading={loading} />
        <StatTile label="Vendors" value={count('vendor')} loading={loading} tone="accent" />
        <StatTile label="Staff" value={count('staff')} loading={loading} tone="info" />
      </StatGrid>
      {!canManage ? <Notice tone="info">Read-only for your role. You can browse, not suspend.</Notice> : null}
      <FilterBar
        summary={loading ? 'Loading…' : `Showing ${filtered.length}`}
        onClear={
          active
            ? () => {
                setQuery('');
                setGroup('all');
              }
            : null
        }
      >
        <SearchField value={query} onChange={setQuery} placeholder="Email, name, phone or ID" />
        <FilterChips
          label="Show"
          value={group}
          onChange={setGroup}
          options={[
            { value: 'all', label: 'Everyone', count: users.length },
            { value: 'buyer', label: 'Buyers', count: count('buyer') },
            { value: 'vendor', label: 'Vendors', count: count('vendor') },
            { value: 'staff', label: 'Staff', count: count('staff') },
          ]}
        />
      </FilterBar>
      {loadError ? (
        <ErrorState message={loadError} />
      ) : loading ? (
        <LoadingRows rows={5} label="Loading users" />
      ) : filtered.length === 0 ? (
        <EmptyState title="No users found" description="Try a different search or filter." />
      ) : (
        <DataTable
          caption="Users"
          columns={COLUMNS}
          rows={filtered}
          rowKey={(u) => u.userId}
          rowHref={(u) => `/users/detail/?id=${encodeURIComponent(u.userId)}`}
        />
      )}
    </div>
  );
}
