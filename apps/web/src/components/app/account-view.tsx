'use client';

import { PausedFeatures } from '../auth/paused-features';
import { hasTwoFactor } from '../auth/two-factor-banner';
import { useNotificationsStore } from '../../lib/app/notifications-store';
import { useAuth } from '../../lib/auth/auth-provider';
import { AppHeader } from './app-header';
import { NotificationsTab } from './account/notifications-tab';
import { PlanTab } from './account/plan-tab';
import { ProfileTab } from './account/profile-tab';
import { SettingsTab } from './account/settings-tab';
import { MenuIcon } from './menu-parts';
import { PillTabs, useTabParam } from './settings-parts';

const TABS = [
  { id: 'profile', label: 'Profile' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'plan', label: 'Plan' },
  { id: 'settings', label: 'Settings' },
] as const;
const IDS = TABS.map((tab) => tab.id);

export type AccountViewProps = {
  audience: 'buyer' | 'vendor';
  /** Vendor mode: the vendor name, and how it is saved. Answers only when the server has saved it. */
  profileName?: string | null;
  onSaveProfileName?: (name: string) => Promise<{ error?: string }>;
  unreadCount: number;
};

/** The buyer page. The vendor page gives its own name and count. */
export function BuyerAccountView() {
  return <AccountView audience="buyer" unreadCount={useNotificationsStore().unreadCount} />;
}

function TwoStepChip({ dark }: { dark?: boolean }) {
  const { user } = useAuth();
  if (!user || hasTwoFactor(user.factors)) return null;
  return (
    <span className={`inline-flex min-h-7 shrink-0 items-center gap-1 rounded-full border border-warning px-2.5 text-xs font-bold ${dark ? 'bg-warning/20 text-surface' : 'bg-warning/20 text-foreground'}`}>
      <MenuIcon name="legal" size={14} />2-step off
    </span>
  );
}

export function AccountView({ audience, profileName, onSaveProfileName, unreadCount }: AccountViewProps) {
  const [tab, setTab] = useTabParam(IDS);
  const root = audience === 'vendor' ? '/vendor' : '/app';
  return (
    <div className={audience === 'vendor' ? '-mt-6 pb-8 lg:mt-0' : 'pb-8'}>
      <div className="lg:hidden"><AppHeader title="Account" action={<TwoStepChip dark />} /></div>
      <div className="hidden items-center gap-3 pb-2 pt-2 lg:flex">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Account</h1>
        <TwoStepChip />
      </div>
      <div className="pt-4 empty:hidden"><PausedFeatures /></div>
      <PillTabs label="Account sections" name="account" tabs={TABS} value={tab} onChange={setTab} />
      <div className="space-y-4" role="tabpanel" id="account-panel" aria-labelledby={`account-tab-${tab}`}>
        {tab === 'profile' ? <ProfileTab audience={audience} profileName={profileName} onSaveProfileName={onSaveProfileName} /> : null}
        {tab === 'notifications' ? <NotificationsTab audience={audience} notificationsPath={`${root}/notifications/`} unreadCount={unreadCount} /> : null}
        {tab === 'plan' ? <PlanTab audience={audience} planPath={`${root}/plan/`} /> : null}
        {tab === 'settings' ? <SettingsTab audience={audience} /> : null}
      </div>
    </div>
  );
}
