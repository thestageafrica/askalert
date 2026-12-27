'use client';

import { useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { uiRoleToDb } from '@askalert/db';
import { useAdminStore } from '../../lib/admin-store';
import { useOpsStore } from '../../lib/ops-store';
import { DeskSettingsPanel, SoundSettingsPanel } from '../../components/desk-settings-panel';
import { VendorStatusEmailPanel } from '../../components/vendor-status-email-panel';
import { StagedWordingPanel } from '../../components/staged-wording-panel';
import { PushEventsPanel } from '../../components/push-events-panel';
import { QuietHoursPanel } from '../../components/quiet-hours-panel';
import { VerificationSettingsPanel } from '../../components/verification-settings-panel';
import { WhatsAppFirstContactPanel } from '../../components/whatsapp-first-contact-panel';
import { RequestAbuseLimitsPanel } from '../../components/request-abuse-limits-panel';
import { LeadsLiveSettingsPanel } from '../../components/leads-live-settings-panel';
import { RatesFeesPanel } from '../../components/rates-fees-panel';
import { ProcessingFeeSettings } from '../../components/processing-fee-settings';
import { PayoutFeeSettings } from '../../components/payout-fee-settings';
import { BookingPolicyPanel } from '../../components/booking-policy-panel';
import { FeeLimitsPanel } from '../../components/fee-limits-panel';
import { VisitPhotoSettingsPanel } from '../../components/visit-photo-panels';
import { StaffPhotoPanel } from '../../components/staff-photo-panel';
import { ReminderWhatsAppPanel } from '../../components/reminder-whatsapp-panel';
import { AccountSecurityPanel } from '../../components/account-security-panel';
import { TwoFactorResetPanel } from '../../components/two-factor-reset-panel';
import { UnlinkTestNumberPanel } from '../../components/unlink-test-number-panel';
import { canEditDeskSettings, canInviteAdmins, canManageSettings, roleLabels, type AdminRole } from '../../lib/roles';

export default function SettingsPage() {
  const { role } = useAdminStore();
  const { inviteStaff } = useOpsStore();
  const locked = !canManageSettings(role);
  const deskLocked = !canEditDeskSettings(role);
  const canInvite = canInviteAdmins(role);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<AdminRole>('operations');
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Settings</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Staff invites, desk hours, sounds, and the security checklist.
        </p>
      </div>

      {canInvite ? (
        <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-extrabold">Invite admin staff</h2>
          <p className="text-sm text-muted-foreground">
            Creates an invitation row. Create the Auth user in Supabase (invite email), then they
            sign in at admin.askalert.com — acceptance grants their role automatically.
          </p>
          <Input
            label="Work email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Select
            label="Role"
            value={inviteRole}
            options={(Object.keys(roleLabels) as AdminRole[]).map((value) => ({
              value,
              label: roleLabels[value],
            }))}
            onChange={(event) => setInviteRole(event.target.value as AdminRole)}
          />
          <Input
            label="Note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          {notice ? <p className="text-sm font-medium">{notice}</p> : null}
          <Button
            onClick={() => {
              void inviteStaff({
                email,
                role: uiRoleToDb(inviteRole),
                note,
              }).then((result) => {
                setNotice(
                  result.ok
                    ? `Invitation saved (${result.id}). Create/invite the Auth user in Supabase next.`
                    : result.error,
                );
              });
            }}
          >
            Save invitation
          </Button>
        </section>
      ) : null}

      <section className="space-y-2 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold">WhatsApp media</h2>
        <p className="text-sm text-muted-foreground">
          Photos, voice notes, documents, and transcripts are kept for 30 days, then deleted,
          unless a file is held for an open claim. Only admins can open them. Links expire after
          about 5 minutes.
        </p>
      </section>
      <StaffPhotoPanel />
      <DeskSettingsPanel locked={deskLocked} />
      <WhatsAppFirstContactPanel locked={deskLocked} />
      <RequestAbuseLimitsPanel locked={deskLocked} />
      <LeadsLiveSettingsPanel locked={deskLocked} />
      <SoundSettingsPanel />
      <VerificationSettingsPanel locked={locked} />
      <VendorStatusEmailPanel locked={locked} />
      <QuietHoursPanel locked={locked} />
      <PushEventsPanel locked={locked} />
      <StagedWordingPanel locked={locked} />
      <RatesFeesPanel locked={locked} />
      <ProcessingFeeSettings locked={locked} />
      <PayoutFeeSettings locked={locked} />
      <BookingPolicyPanel locked={locked} />
      <FeeLimitsPanel locked={locked} />
      <VisitPhotoSettingsPanel locked={locked} />
      <ReminderWhatsAppPanel locked={locked} />
      <UnlinkTestNumberPanel locked={locked} />
      <TwoFactorResetPanel locked={!canInvite} />
      <AccountSecurityPanel canFreeze={canInvite} />

      <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold text-foreground">Admin security checklist</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted-foreground">
          <li>Admin hostname is admin.askalert.com (not the buyer site).</li>
          <li>Staff sign in with email, password and an authenticator code. Two-factor is required.</li>
          <li>Only invited admin roles can enter; buyer accounts are rejected.</li>
          <li>30-minute idle timeout; use “Sign out everywhere” on shared devices.</li>
          <li>Optional but recommended: Cloudflare Access on admin.askalert.com.</li>
          <li>Never put SUPABASE_SERVICE_ROLE_KEY in Pages env.</li>
          <li>Apply migration 20260330000001_admin_ops.sql before relying on RPCs.</li>
        </ul>
      </section>

      <div className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
        <p className="font-semibold text-foreground">Cloudflare Access</p>
        <p className="mt-2">
          Keep Access as defence in depth on{' '}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 text-xs text-foreground">
            admin.askalert.com
          </code>
          . See <code className="text-xs">DEPLOY.md</code>.
        </p>
      </div>

      {locked ? (
        <p className="text-sm font-semibold text-orange-700">
          Some settings are locked for your role.
        </p>
      ) : null}
    </div>
  );
}
