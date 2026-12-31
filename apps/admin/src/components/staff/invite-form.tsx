'use client';

import { countOf } from '@askalert/core';
import { useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { emailProblem } from '../../../../../supabase/functions/_shared/staff-admin';
import { ACCESS_STEP, DB_ROLES, adminStaff, staffMessage, staffRoleLabel, type DbRole } from '../../lib/staff-admin';
import { Notice, Panel } from '../admin-ui';
import { ProofFields, emptyProof } from './proof-fields';

export function InviteForm({ hours, onDone }: { hours: number; onDone: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<DbRole>('admin_operations');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState(emptyProof);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const address = email.trim().toLowerCase();

  function review() {
    const problem = emailProblem(address);
    setNotice(problem ? { ok: false, text: staffMessage(problem) } : null);
    setConfirming(!problem);
  }

  async function send() {
    setBusy(true);
    const reply = await adminStaff({ action: 'invite', email: address, role, note, ...proof });
    setBusy(false);
    setProof(emptyProof);
    if (!reply.ok) {
      setNotice({ ok: false, text: staffMessage(reply.code) });
      return;
    }
    setNotice(
      reply.sent
        ? { ok: true, text: `Invitation sent. ${ACCESS_STEP}` }
        : { ok: false, text: `The invitation is saved but the email did not go. Use Resend. ${ACCESS_STEP}` },
    );
    setConfirming(false);
    setEmail('');
    setNote('');
    await onDone();
  }

  return (
    <Panel title="Invite staff" description={`They get a one-time link that works for ${countOf(hours, 'hour')}.`}>
      <div className="space-y-3">
        <Notice tone="warning">{ACCESS_STEP}</Notice>
        <Input label="Work email" type="email" autoComplete="off" value={email} onChange={(event) => { setEmail(event.target.value); setConfirming(false); }} />
        <Select
          label="Role"
          value={role}
          options={DB_ROLES.map((value) => ({ value, label: staffRoleLabel(value) }))}
          onChange={(event) => { setRole(event.target.value as DbRole); setConfirming(false); }}
        />
        <Input label="Note (optional, staff only)" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
        {notice ? <Notice tone={notice.ok ? 'success' : 'danger'}>{notice.text}</Notice> : null}
        {confirming ? (
          <div className="space-y-3">
            <Notice tone="info">
              Send an invitation to <strong className="break-all">{address}</strong> as {staffRoleLabel(role)}? Read the address again before you send.
            </Notice>
            {role === 'admin_super' ? <ProofFields proof={proof} onChange={setProof} /> : null}
            <div className="flex flex-wrap gap-2">
              <Button loading={busy} onClick={() => void send()}>Send invitation</Button>
              <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>Go back</Button>
            </div>
          </div>
        ) : (
          <Button disabled={!address} onClick={review}>Review invitation</Button>
        )}
      </div>
    </Panel>
  );
}
