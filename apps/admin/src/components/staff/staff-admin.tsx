'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import {
  ACCESS_STEP,
  DB_ROLES,
  adminStaff,
  loadStaff,
  staffMessage,
  staffRoleLabel,
  type DbRole,
  type Invitation,
  type StaffList,
  type StaffMember,
} from '../../lib/staff-admin';
import { adminRpc } from '../../lib/admin-rpc';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { ErrorState, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from '../admin-ui';
import { InviteForm } from './invite-form';
import { ProofFields, emptyProof } from './proof-fields';

const when = (value: string | null) => (value ? new Date(value).toLocaleString('en-NG') : 'never');

const STATUS_TONE: Record<Invitation['status'], 'info' | 'success' | 'warning' | 'danger' | 'neutral'> = {
  pending: 'info',
  accepted: 'success',
  expired: 'warning',
  revoked: 'neutral',
  invalid: 'danger',
};

type Run = (body: Record<string, unknown>, done: string) => Promise<void>;

export function StaffAdmin() {
  const [list, setList] = useState<StaffList | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const next = await loadStaff();
    setFailed(!next);
    if (next) setList(next);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run: Run = async (body, done) => {
    setBusy(true);
    const reply = await adminStaff(body);
    setBusy(false);
    setNotice(reply.ok ? { ok: true, text: reply.sent === false ? 'Saved, but the email did not go. Use Resend.' : done } : { ok: false, text: staffMessage(reply.code) });
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Staff" description="Invite people to the admin, and manage who has access." />
      {failed ? <ErrorState message="The staff list could not be loaded." onRetry={() => void load()} /> : null}
      {!list && !failed ? <LoadingRows label="Loading staff" /> : null}
      {notice ? <Notice tone={notice.ok ? 'success' : 'danger'}>{notice.text}</Notice> : null}
      {list ? (
        <>
          <InviteForm hours={list.hours} onDone={load} />
          <Panel title="Invitations">
            {list.invitations.length === 0 ? <p className="text-sm text-muted-foreground">No invitations yet.</p> : null}
            <ul className="space-y-3">
              {list.invitations.map((row) => (
                <InvitationRow key={row.id} row={row} busy={busy} run={run} />
              ))}
            </ul>
          </Panel>
          <Panel title="Staff">
            <ul className="space-y-3">
              {list.staff.map((member) => (
                <StaffRow key={member.user_id} member={member} busy={busy} run={run} />
              ))}
            </ul>
          </Panel>
          <LinkLifetime hours={list.hours} onSaved={load} />
        </>
      ) : null}
    </div>
  );
}

function InvitationRow({ row, busy, run }: { row: Invitation; busy: boolean; run: Run }) {
  const [asking, setAsking] = useState(false);
  const [proof, setProof] = useState(emptyProof);
  const open = row.status === 'pending' || row.status === 'expired';

  async function resend() {
    if (row.role === 'admin_super' && !asking) {
      setAsking(true);
      return;
    }
    await run({ action: 'resend', id: row.id, ...proof }, `A new link was sent and the old one no longer works. ${ACCESS_STEP}`);
    setProof(emptyProof);
    setAsking(false);
  }

  return (
    <li className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all font-semibold">{row.email}</span>
        <StatusBadge tone={STATUS_TONE[row.status]}>{row.status}</StatusBadge>
      </div>
      <p className="text-muted-foreground">
        {staffRoleLabel(row.role)}. Created {when(row.created_at)}.
        {row.status === 'pending' ? ` Link works until ${when(row.expires_at)}.` : ''}
        {row.status === 'accepted' ? ` Accepted ${when(row.accepted_at)}.` : ''}
      </p>
      {row.note ? <p className="text-muted-foreground">Note: {row.note}</p> : null}
      {asking ? <ProofFields proof={proof} onChange={setProof} /> : null}
      {open ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy} onClick={() => void resend()}>Resend</Button>
          <Button variant="secondary" loading={busy} onClick={() => void run({ action: 'revoke', id: row.id }, 'Invitation revoked. The link no longer works.')}>Revoke</Button>
        </div>
      ) : null}
    </li>
  );
}

function StaffRow({ member, busy, run }: { member: StaffMember; busy: boolean; run: Run }) {
  const [role, setRole] = useState<DbRole>(member.role);
  const [proof, setProof] = useState(emptyProof);
  const [confirming, setConfirming] = useState(false);
  const changed = role !== member.role;

  return (
    <li className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all font-semibold">{member.email ?? member.user_id}{member.self ? ' (you)' : ''}</span>
        <StatusBadge tone={member.active ? 'success' : 'neutral'}>{member.active ? 'active' : 'deactivated'}</StatusBadge>
      </div>
      <p className="text-muted-foreground">
        {staffRoleLabel(member.role)}. Two-factor {member.two_factor ? 'on' : 'off'}. Last sign-in: {when(member.last_sign_in_at)}.
      </p>
      {member.self ? null : (
        <>
          <Select label="Role" value={role} options={DB_ROLES.map((value) => ({ value, label: staffRoleLabel(value) }))} onChange={(event) => setRole(event.target.value as DbRole)} />
          {changed && role === 'admin_super' ? <ProofFields proof={proof} onChange={setProof} /> : null}
          <div className="flex flex-wrap gap-2">
            {changed ? (
              <Button loading={busy} onClick={() => void run({ action: 'set_role', id: member.user_id, role, ...proof }, 'Role changed.').then(() => setProof(emptyProof))}>
                Save role
              </Button>
            ) : null}
            {member.active ? (
              <Button
                variant="secondary"
                loading={busy}
                onClick={() => {
                  if (!confirming) {
                    setConfirming(true);
                    return;
                  }
                  setConfirming(false);
                  void run({ action: 'set_active', id: member.user_id, active: false }, 'Deactivated and signed out everywhere.');
                }}
              >
                {confirming ? 'Confirm: deactivate and sign out' : 'Deactivate'}
              </Button>
            ) : (
              <Button variant="secondary" loading={busy} onClick={() => void run({ action: 'set_active', id: member.user_id, active: true }, 'Reactivated.')}>
                Reactivate
              </Button>
            )}
          </div>
        </>
      )}
    </li>
  );
}

function LinkLifetime({ hours, onSaved }: { hours: number; onSaved: () => Promise<void> }) {
  const [value, setValue] = useState(String(hours));
  const [notice, setNotice] = useState<string | null>(null);

  async function save() {
    const next = Number(value);
    const client = adminBrowserClient();
    if (!client || !Number.isInteger(next) || next < 1 || next > 168) {
      setNotice('Enter a whole number of hours from 1 to 168.');
      return;
    }
    const { error } = await adminRpc(client, 'set_app_setting', { p_key: 'staff_invite_hours', p_value: String(next) });
    setNotice(error ? 'Not saved.' : 'Saved. It applies to links sent from now on.');
    if (!error) await onSaved();
  }

  return (
    <Panel title="Invitation link lifetime">
      <div className="flex flex-wrap items-end gap-3">
        <Input label="Hours" inputMode="numeric" value={value} onChange={(event) => setValue(event.target.value.replace(/\D/g, ''))} />
        <Button variant="secondary" onClick={() => void save()}>Save</Button>
      </div>
      {notice ? <p role="status" className="mt-2 text-sm">{notice}</p> : null}
    </Panel>
  );
}
