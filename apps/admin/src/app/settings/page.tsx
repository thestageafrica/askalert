'use client';

import { useAdminStore } from '../../lib/admin-store';
import { FeatureSwitchesPanel } from '../../components/feature-switches-panel';
import { ChannelSettingsPanel } from '../../components/channel-settings-panel';
import { WebsiteSettingsPanel } from '../../components/website-settings-panel';
import { SectionTabs, type PageSection } from '../../components/section-tabs';
import { FEATURE_NAMES } from '../../lib/phase14';
import { Notice } from '../../components/admin-ui';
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
import { canEditDeskSettings, canInviteAdmins, canManageSettings } from '../../lib/roles';

export default function SettingsPage() {
  const { role } = useAdminStore();
  const locked = !canManageSettings(role);
  const deskLocked = !canEditDeskSettings(role);
  const canInvite = canInviteAdmins(role);

  const sections: PageSection[] = [
    {
      id: 'features', label: 'Features', finds: ['Features', ...FEATURE_NAMES],
      content: role === 'super_admin' ? <FeatureSwitchesPanel /> : <Notice tone="warning">Only a super admin can see and change these.</Notice>,
    },
    {
      id: 'desk', label: 'Desk and sounds', finds: ['Desk hours and escalation', 'Notification sounds', 'Your staff photo'],
      content: <><StaffPhotoPanel /><DeskSettingsPanel locked={deskLocked} /><SoundSettingsPanel /></>,
    },
    {
      id: 'whatsapp', label: 'WhatsApp', finds: ['WhatsApp first-contact & free allowance', 'Vendor lead WhatsApp live', 'Visit reminders on WhatsApp', 'WhatsApp media', 'Unlink a test number'],
      content: (
        <>
          <WhatsAppFirstContactPanel locked={deskLocked} />
          <LeadsLiveSettingsPanel locked={deskLocked} />
          <ReminderWhatsAppPanel locked={locked} />
          <UnlinkTestNumberPanel locked={locked} />
          <section className="space-y-2 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
            <h2 className="text-sm font-extrabold">WhatsApp media</h2>
            <p className="text-sm text-muted-foreground">
              Photos, voice notes, documents, and transcripts are deleted after the time set under Usage costs and limits,
              unless a file is held for an open claim. Only admins can open them. Links expire after
              about 5 minutes.
            </p>
          </section>
        </>
      ),
    },
    {
      id: 'channel', label: 'Community and Channel', finds: ['WhatsApp Channel link', 'Community link', 'WhatsApp invitation', 'Link opens'],
      content: <ChannelSettingsPanel />,
    },
    {
      id: 'website', label: 'Website', finds: ['Website contact', 'Floating WhatsApp button', 'Hero ask box', 'Newsletter', 'Install AskAlert', 'Social links'],
      content: <WebsiteSettingsPanel />,
    },
    {
      id: 'messages', label: 'Messages and quiet hours', finds: ['Quiet hours', 'Push for events', 'Vendor status emails'],
      content: <><QuietHoursPanel locked={locked} /><PushEventsPanel locked={locked} /><VendorStatusEmailPanel locked={locked} /></>,
    },
    {
      id: 'money', label: 'Money', finds: ['Rates & fees', 'Processing fee and prices', 'Payout fee', 'Staged payout wording'],
      content: <><RatesFeesPanel locked={locked} /><ProcessingFeeSettings locked={locked} /><PayoutFeeSettings locked={locked} /><StagedWordingPanel locked={locked} /></>,
    },
    {
      id: 'visits', label: 'Bookings and visits', finds: ['Booking rules', 'Inspection fee limits', 'Visit photo'],
      content: <><BookingPolicyPanel locked={locked} /><FeeLimitsPanel locked={locked} /><VisitPhotoSettingsPanel locked={locked} /></>,
    },
    {
      id: 'safety', label: 'Safety limits', finds: ['Request abuse limits', 'Vendor identity checks'],
      content: <><RequestAbuseLimitsPanel locked={deskLocked} /><VerificationSettingsPanel locked={locked} /></>,
    },
    {
      id: 'security', label: 'Security', finds: ['Reset two-factor', 'Account security', 'Admin security checklist', 'Cloudflare Access'],
      content: (
        <>
          <TwoFactorResetPanel locked={!canInvite} />
          <AccountSecurityPanel canFreeze={canInvite} />
          <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
            <h2 className="text-sm font-extrabold text-foreground">Admin security checklist</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted-foreground">
              <li>Admin hostname is admin.askalert.com (not the buyer site).</li>
              <li>Staff sign in with email, password and an authenticator code. Two-factor is required.</li>
              <li>Only invited admin roles can enter; buyer accounts are rejected. Invite staff on the Staff page.</li>
              <li>30-minute idle timeout; use “Sign out everywhere” on shared devices.</li>
              <li>Cloudflare Access on admin.askalert.com: add each staff email to its policy.</li>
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
        </>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Settings</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Pick a section, or type a word to find a setting.
        </p>
      </div>
      {locked ? <p className="text-sm font-semibold text-orange-text">Some settings are locked for your role.</p> : null}
      <SectionTabs label="Settings sections" search="Find a setting" sections={sections} />
    </div>
  );
}
