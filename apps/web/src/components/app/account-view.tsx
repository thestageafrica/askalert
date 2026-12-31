'use client';

import { PausedFeatures } from '../auth/paused-features';
import { MyId } from './my-id';
import { useEffect, useRef, useState } from 'react';
import { Button, Input, cn, useTheme, type Theme } from '@askalert/ui';
import { AppHeader } from './app-header';
import { Avatar } from './avatar';
import { PhotoUpload } from './photo-upload';
import { useModeAvatar } from '../../lib/app/use-mode-avatar';
import { useAuth } from '../../lib/auth/auth-provider';
import { callPhoneRpc, maskPhoneE164 } from '../../lib/auth/phone';
import { authClient } from '../../lib/auth/supabase-auth';
import { loadDeviceSubscription, type DeviceSubscription } from '../../lib/notifications/prefs';
import { useMode } from '../../lib/auth/mode-provider';
import { useMockStore } from '../../lib/app/mock-store';
import type { AccountSettings } from '../../lib/app/types';
import { useNotificationsStore } from '../../lib/app/notifications-store';
import { ConfirmNumberChange } from '../auth/confirm-number-change';
import { WhatsAppVerifyCard } from '../auth/whatsapp-verify-card';
import { WhatsAppNumberSection } from '../auth/whatsapp-number-section';
import { LateCodeCard } from './late-code-card';
import {
  getPushPermissionState,
  pushStateLabel,
  subscribeToPush,
  type PushPermissionState,
} from '../../lib/app/push-client';

const TABS = [
  { id: 'profile', label: 'Profile' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'plan', label: 'Plan' },
  { id: 'settings', label: 'Settings' },
] as const;

type AccountTab = (typeof TABS)[number]['id'];

export type AccountViewProps = {
  /** When vendor, name/links stay on vendor mode paths and vendor_profiles. */
  audience?: 'buyer' | 'vendor';
  /** Override display name (vendor_profiles.display_name). */
  profileName?: string | null;
  onSaveProfileName?: (name: string) => Promise<{ error?: string }>;
  notificationsHref?: string;
  planHref?: string;
  unreadCount?: number;
};

/** Buyer entry uses NotificationsStoreProvider; vendor passes unreadCount explicitly. */
export function AccountView(props: AccountViewProps = {}) {
  if (props.audience === 'vendor' || props.unreadCount !== undefined) {
    return <AccountViewInner {...props} unreadCount={props.unreadCount ?? 0} />;
  }
  return <BuyerAccountView {...props} />;
}

function BuyerAccountView(props: AccountViewProps) {
  const { unreadCount } = useNotificationsStore();
  return <AccountViewInner {...props} unreadCount={unreadCount} />;
}

function AccountViewInner({
  audience = 'buyer',
  profileName,
  onSaveProfileName,
  notificationsHref,
  planHref,
  unreadCount = 0,
}: AccountViewProps) {
  const { account, updateAccount } = useMockStore();
  const notificationsPath = notificationsHref ?? '/app/notifications/';
  const planPath = planHref ?? '/app/plan/';
  const { profile, user, roles, refreshAccount, requestDeletion, signOut, supabaseConfigured } = useAuth();
  const { mode, vendorCta, switchTo } = useMode();
  const photoMode = audience === 'vendor' || mode === 'vendor' ? 'vendor' : 'buyer';
  const { photoUrl: modeAvatarUrl, setPhotoUrl: setModeAvatarUrl } = useModeAvatar(photoMode);
  const displayName =
    (profileName !== undefined && profileName !== null && profileName !== ''
      ? profileName
      : null) ||
    (audience === 'vendor' ? null : profile?.displayName) ||
    user?.email ||
    'No name set';
  const [tab, setTab] = useState<AccountTab>('profile');
  const [pushState, setPushState] = useState<PushPermissionState>('default');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [deleteMessage, setDeleteMessage] = useState<string | null>(null);
  const [changingNumber, setChangingNumber] = useState(false);
  const [numberChangeConfirmed, setNumberChangeConfirmed] = useState(false);
  const [vendorAlertsEnabled, setVendorAlertsEnabled] = useState(true);
  const [vendorAlertsBusy, setVendorAlertsBusy] = useState(false);
  const [vendorAlertsNotice, setVendorAlertsNotice] = useState<string | null>(null);
  const [waMarketingOptIn, setWaMarketingOptIn] = useState(false);
  const [waMarketingBusy, setWaMarketingBusy] = useState(false);
  const [waMarketingNotice, setWaMarketingNotice] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [nameEdit, setNameEdit] = useState('');
  const [nameBusy, setNameBusy] = useState(false);
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  const [nameEditOpen, setNameEditOpen] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const isVendor = roles.some((r) => r.role === 'vendor');

  useEffect(() => {
    setAvatarUrl(modeAvatarUrl);
  }, [modeAvatarUrl]);

  const saveName = async () => {
    const trimmed = nameEdit.trim();
    if (!trimmed) return;
    setNameBusy(true);
    setNameNotice(null);

    if (onSaveProfileName) {
      const result = await onSaveProfileName(trimmed);
      setNameBusy(false);
      if (result.error) {
        setNameNotice(result.error);
        return;
      }
      setNameNotice('Name updated.');
      setNameEditOpen(false);
      return;
    }

    const client = authClient();
    if (!client || !user?.id) {
      setNameBusy(false);
      setNameNotice('Sign in to change your name.');
      return;
    }
    const { error } = await (client as unknown as {
      from: (t: string) => { update: (d: Record<string, unknown>) => { eq: (c: string, v: string) => Promise<{ error: { message?: string } | null }> } }
    }).from('profiles').update({ display_name: trimmed }).eq('id', user.id);
    setNameBusy(false);
    if (error) {
      setNameNotice(error.message ?? 'Could not save name.');
      return;
    }
    setNameNotice('Name updated.');
    setNameEditOpen(false);
    void refreshAccount();
  };

  const [pushDevice, setPushDevice] = useState<DeviceSubscription>('checking');
  useEffect(() => {
    setPushState(getPushPermissionState());
  }, []);

  // Permission being on is not the same as this account having this device saved: another account may have taken it.
  useEffect(() => {
    const client = authClient();
    if (!client || !user?.id) return;
    let live = true;
    void loadDeviceSubscription(client).then((status) => {
      if (live) setPushDevice(status);
    });
    return () => {
      live = false;
    };
  }, [user?.id, pushState, pushBusy]);

  useEffect(() => {
    const client = authClient();
    if (!client || !user?.id) return;
    void (
      client as unknown as {
        from: (table: string) => {
          select: (cols: string) => {
            eq: (col: string, val: string) => {
              maybeSingle: () => Promise<{ data: { opted_in?: boolean } | null }>;
            };
          };
        };
      }
    )
      .from('whatsapp_marketing_consents')
      .select('opted_in')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (typeof data?.opted_in === 'boolean') {
          setWaMarketingOptIn(data.opted_in);
        }
      });
  }, [user?.id]);

  useEffect(() => {
    const client = authClient();
    if (!client || !isVendor) return;
    void callPhoneRpc<{ vendor_alerts_paused?: boolean }>(client, 'phone_verification_status').then(
      ({ data }) => {
        setVendorAlertsEnabled(!data?.vendor_alerts_paused);
      },
    );
  }, [isVendor, profile?.phoneVerifiedAt]);

  const enablePush = async () => {
    setPushBusy(true);
    setPushMessage(null);
    const result = await subscribeToPush();
    setPushBusy(false);
    if (result.ok) {
      setPushState('enabled');
      setPushDevice('subscribed');
      setPushMessage('Notifications are on for this device. Keep the app closed for the push test.');
      return;
    }
    setPushState(result.state);
    if (result.error) {
      setPushMessage(result.error);
      return;
    }
    if (result.state === 'ios_needs_homescreen') {
      setPushMessage(
        'On iPhone, add AskAlert to Home Screen, open it from that icon, then try again.',
      );
    } else if (result.state === 'blocked') {
      setPushMessage('Notifications are blocked in browser settings.');
    } else if (result.state === 'unsupported') {
      setPushMessage('Push is not supported on this browser.');
    }
  };

  return (
    <div>
      <div className="lg:hidden">
        <AppHeader title="Account" subtitle="Your number, alerts and privacy." />
      </div>
      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Account</h1>
        <p className="mt-2 text-sm text-muted-foreground">Your number, alerts and privacy.</p>
      </div>
      <PausedFeatures />

      <div
        role="tablist"
        aria-label="Account sections"
        className="sticky top-0 z-10 -mx-4 flex gap-1 overflow-x-auto border-b border-border/70 bg-surface-subtle/95 px-4 py-2 backdrop-blur lg:static lg:mx-0 lg:rounded-[1.25rem] lg:border lg:border-border/60 lg:bg-card lg:px-2 lg:py-2 lg:shadow-sm"
      >
        {TABS.map((item) => {
          const selected = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              id={`account-tab-${item.id}`}
              className={cn(
                'min-h-11 shrink-0 rounded-2xl px-4 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                selected
                  ? 'bg-orange-500 text-navy-900'
                  : 'text-muted-foreground hover:bg-card-muted hover:text-foreground',
              )}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="space-y-4 pt-4" role="tabpanel" aria-labelledby={`account-tab-${tab}`}>
        {tab === 'profile' ? (
          <>
          <MyId />
          {/* Avatar + name header */}
          <section className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
            <div className="flex flex-col items-center gap-4 px-5 py-6">
              <PhotoUpload
                mode={photoMode}
                currentUrl={avatarUrl}
                onApproved={(url) => {
                  setAvatarUrl(url);
                  setModeAvatarUrl(url);
                }}
              />

              {/* Display name */}
              <div className="w-full max-w-sm space-y-2 text-center">
                {nameEditOpen ? (
                  <div className="flex flex-col gap-2">
                    <Input
                      ref={nameInputRef}
                      label="Display name"
                      placeholder="Your name"
                      value={nameEdit}
                      onChange={(e) => setNameEdit(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void saveName()}
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        className="min-h-10 flex-1 text-xs"
                        loading={nameBusy}
                        onClick={() => void saveName()}
                      >
                        Save
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className="min-h-10 text-xs"
                        onClick={() => { setNameEditOpen(false); setNameNotice(null); }}
                      >
                        Cancel
                      </Button>
                    </div>
                    {nameNotice ? (
                      <p role="status" className="text-xs text-muted-foreground">{nameNotice}</p>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2">
                    <p className="truncate text-base font-extrabold text-foreground">
                      {displayName}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setNameEdit(
                          (profileName !== undefined && profileName !== null
                            ? profileName
                            : profile?.displayName) ?? '',
                        );
                        setNameEditOpen(true);
                        setNameNotice(null);
                        setTimeout(() => nameInputRef.current?.focus(), 50);
                      }}
                      className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-muted-foreground transition hover:bg-card-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                      aria-label="Edit display name"
                    >
                      Edit
                    </button>
                  </div>
                )}

                <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  {profile?.phoneE164 || profile?.phoneVerifiedAt ? (
                    <>
                      <span>{maskPhoneE164(profile.phoneE164) ?? 'WhatsApp username account'}</span>
                      {profile.phoneVerifiedAt ? (
                        <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-bold text-orange-text">
                          Verified
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span>Add your WhatsApp number below</span>
                  )}
                </p>
              </div>
            </div>
          </section>

          <section className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
            <div className="border-b border-border/70 bg-gradient-to-r from-navy-950 to-navy-900 px-4 py-4 text-surface">
              <p className="text-xs font-semibold uppercase tracking-wide text-orange-400">WhatsApp</p>
              <p className="mt-1 text-sm font-extrabold">
                {profile?.displayName || user?.email || 'Your AskAlert account'}
              </p>
            </div>
            <div className="space-y-4 p-4">
              {supabaseConfigured ? (
                <>
                  {profile?.phoneVerifiedAt && !changingNumber ? (
                    <div className="space-y-3 rounded-2xl border border-border/60 bg-background/60 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-muted-foreground">WhatsApp number</p>
                          <p className="mt-0.5 text-sm font-extrabold text-foreground">
                            {maskPhoneE164(profile.phoneE164) ?? 'WhatsApp username account'}
                          </p>
                        </div>
                        <span className="rounded-full bg-orange-500/15 px-3 py-1 text-xs font-bold text-orange-text">
                          Verified
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-h-11"
                        onClick={() => setChangingNumber(true)}
                      >
                        Change number
                      </Button>
                    </div>
                  ) : changingNumber && !numberChangeConfirmed ? (
                    <ConfirmNumberChange onConfirmed={() => setNumberChangeConfirmed(true)} onCancel={() => setChangingNumber(false)} />
                  ) : (
                    <WhatsAppVerifyCard
                      initialPhone={changingNumber ? '' : profile?.phoneE164}
                      isChangeFlow={changingNumber}
                      onVerified={() => {
                        setChangingNumber(false);
                        setNumberChangeConfirmed(false);
                        void refreshAccount();
                      }}
                      onCancel={changingNumber ? () => setChangingNumber(false) : undefined}
                    />
                  )}

                  {isVendor && profile?.phoneVerifiedAt ? (
                    <div className="space-y-2 rounded-2xl border border-border/60 bg-background/60 p-3">
                      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-foreground">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-5 shrink-0"
                          checked={vendorAlertsEnabled}
                          disabled={vendorAlertsBusy}
                          onChange={(event) => {
                            const next = event.target.checked;
                            const client = authClient();
                            if (!client) return;
                            setVendorAlertsBusy(true);
                            setVendorAlertsNotice(null);
                            void callPhoneRpc(client, 'set_vendor_whatsapp_alerts', {
                              p_enabled: next,
                            }).then(({ error: rpcErr }) => {
                                setVendorAlertsBusy(false);
                                if (rpcErr) {
                                  setVendorAlertsNotice('Could not update WhatsApp alerts right now.');
                                  return;
                                }
                                setVendorAlertsEnabled(next);
                                setVendorAlertsNotice(
                                  next
                                    ? 'WhatsApp job alerts are on for your verified number.'
                                    : 'WhatsApp job alerts are paused.',
                                );
                              });
                          }}
                        />
                        <span>
                          <span className="block font-semibold">Receive vendor lead alerts on WhatsApp</span>
                          <span className="block text-xs text-muted-foreground">
                            Uses your verified AskAlert WhatsApp number automatically. No second code needed.
                          </span>
                        </span>
                      </label>
                      {vendorAlertsNotice ? (
                        <p role="status" className="text-xs font-medium text-foreground">
                          {vendorAlertsNotice}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Lost your SIM or got a recycled number? Email{' '}
                    <a
                      href="mailto:support@askalert.com"
                      className="font-semibold text-foreground underline underline-offset-2"
                    >
                      support@askalert.com
                    </a>{' '}
                    for number recovery after identity confirmation.
                  </p>
                </>
              ) : (
                <Input
                  label="WhatsApp number"
                  placeholder="Add your WhatsApp number"
                  value={account.phone}
                  onChange={(event) => updateAccount({ phone: event.target.value })}
                />
              )}
              {supabaseConfigured ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    onClick={() => switchTo('vendor')}
                  >
                    {vendorCta.label}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11"
                    onClick={() => void signOut(true)}
                  >
                    Sign out everywhere
                  </Button>
                </div>
              ) : null}
            </div>
          </section>
          {supabaseConfigured ? <LateCodeCard /> : null}
          </>
        ) : null}

        {tab === 'notifications' ? (
          <>
            <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
              <h2 className="text-sm font-bold text-foreground">Push notifications</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Status:{' '}
                {pushState === 'enabled' && pushDevice === 'not_subscribed'
                  ? 'Off on this device'
                  : pushStateLabel(pushState)}
                . Quiet hours default to 9pm–7am.
              </p>
              {pushMessage ? (
                <p className="mt-2 text-sm font-medium text-navy-950">{pushMessage}</p>
              ) : null}
              <Button
                type="button"
                className="mt-4 w-full min-h-11"
                disabled={
                  pushBusy || pushState === 'unsupported' || pushState === 'blocked'
                }
                onClick={() => void enablePush()}
              >
                {pushBusy
                  ? 'Enabling…'
                  : pushState === 'enabled' && pushDevice === 'subscribed'
                    ? 'Register this device again'
                    : pushState === 'enabled' && pushDevice === 'not_subscribed'
                      ? 'Turn push back on for this device'
                      : 'Turn on notifications'}
              </Button>
              {pushState === 'enabled' && pushDevice === 'not_subscribed' ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Permission is on, but this device is not saved for your account. Another account may be using it. Tap to turn push back on here.
                </p>
              ) : pushState === 'enabled' ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Permission is on. Tap again to save this phone for closed-app push.
                </p>
              ) : null}
              <Button href={notificationsPath} variant="secondary" className="mt-2 w-full min-h-11">
                Notification centre{unreadCount > 0 ? ` (${unreadCount})` : ''}
              </Button>
            </section>

            <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
              <h2 className="text-sm font-bold text-foreground">Notification preferences</h2>
              <div className="mt-3 space-y-1">
                {(
                  [
                    ['notifyQuotes', 'Quote updates'],
                    ['notifyChat', 'Chat messages'],
                    ['notifyMarketing', 'Tips and offers'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex min-h-12 items-center justify-between gap-3 rounded-2xl px-2 text-sm font-medium"
                  >
                    <span>{label}</span>
                    <Toggle
                      checked={account[key]}
                      onChange={(checked) => updateAccount({ [key]: checked })}
                      label={label}
                    />
                  </label>
                ))}
              </div>
              <Button href="/app/notifications/settings/" variant="secondary" className="mt-3 w-full min-h-11">
                Email, WhatsApp and push settings
              </Button>
            </section>

            <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
              <div className="flex min-h-12 items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-foreground">
                    WhatsApp marketing messages
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Opt in to occasional AskAlert offers and referral updates on WhatsApp (at most
                    2 per week). Reply STOP on WhatsApp any time to opt out.
                  </p>
                </div>
                <Toggle
                  checked={waMarketingOptIn}
                  label="WhatsApp marketing messages"
                  onChange={(next) => {
                    if (waMarketingBusy) return;
                    const client = authClient();
                    if (!client || !supabaseConfigured) {
                      setWaMarketingOptIn(next);
                      setWaMarketingNotice(
                        next
                          ? 'WhatsApp marketing messages enabled.'
                          : 'WhatsApp marketing messages turned off.',
                      );
                      return;
                    }
                    setWaMarketingBusy(true);
                    setWaMarketingNotice(null);
                    void callPhoneRpc<{ opted_in?: boolean }>(
                      client,
                      'set_whatsapp_marketing_optin',
                      { p_opted_in: next },
                    ).then(({ error }) => {
                      setWaMarketingBusy(false);
                      if (error) {
                        setWaMarketingNotice('Could not save your WhatsApp preference right now.');
                        return;
                      }
                      setWaMarketingOptIn(next);
                      setWaMarketingNotice(
                        next
                          ? 'Opted in to WhatsApp marketing messages. Reply STOP any time to opt out.'
                          : 'Opted out of WhatsApp marketing messages.',
                      );
                    });
                  }}
                />
              </div>
              {waMarketingNotice ? (
                <p role="status" className="mt-2 text-xs font-medium text-foreground">
                  {waMarketingNotice}
                </p>
              ) : null}
            </section>
          </>
        ) : null}

        {tab === 'plan' ? (
          <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
            <h2 className="text-sm font-bold text-foreground">Your plan</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              See remaining requests, vendors and messages in plain language.
            </p>
            <div className="mt-4">
              <Button href={planPath} className="w-full min-h-11">
                Open plan
              </Button>
            </div>
          </section>
        ) : null}

        {tab === 'settings' ? (
          <>
            {supabaseConfigured ? <WhatsAppNumberSection /> : null}
            {supabaseConfigured ? (
              <Button href="/app/account/security/" variant="secondary" className="min-h-11 w-full">
                Security
              </Button>
            ) : null}
            {supabaseConfigured ? (
              <Button href={audience === 'vendor' ? '/vendor/account/blocked/' : '/app/account/blocked/'} variant="secondary" className="min-h-11 w-full">
                Blocked people
              </Button>
            ) : null}

            <AppearanceSection />

            <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
              <h2 className="text-sm font-bold text-foreground">Language</h2>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(
                  [
                    ['en', 'English'],
                    ['pidgin', 'Pidgin (soon)'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={cn(
                      'min-h-11 rounded-2xl text-sm font-bold transition',
                      account.language === value
                        ? 'border border-orange-500 bg-orange-500/10 text-navy-900'
                        : 'border border-border bg-card-muted text-muted-foreground',
                    )}
                    onClick={() => updateAccount({ language: value })}
                    disabled={value === 'pidgin'}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>

            <QuietHoursSection account={account} onUpdate={updateAccount} />

            <InstallAppSection />

            <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
              <h2 className="text-sm font-bold text-foreground">Data and privacy</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Vendors only see your contact after you pay. Account deletion is a soft request first —
                we keep what we need for disputes and the law, then remove the rest.
              </p>
              {deleteMessage ? (
                <p className="mt-2 text-sm font-medium text-foreground">{deleteMessage}</p>
              ) : null}
              <div className="mt-4 flex flex-col gap-2">
                {supabaseConfigured ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    onClick={() => {
                      void requestDeletion().then((result) => {
                        setDeleteMessage(
                          result.error ??
                            'Deletion requested. We will process it and email you when it is done.',
                        );
                      });
                    }}
                  >
                    Request account deletion
                  </Button>
                ) : null}
                <Button href="/privacy" variant="secondary">
                  Privacy policy
                </Button>
                <Button href="/terms" variant="ghost">
                  Terms
                </Button>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}

const QUIET_START_OPTIONS = [
  { value: '20:00', label: '8 PM' },
  { value: '21:00', label: '9 PM' },
  { value: '22:00', label: '10 PM' },
  { value: '23:00', label: '11 PM' },
];

const QUIET_END_OPTIONS = [
  { value: '06:00', label: '6 AM' },
  { value: '07:00', label: '7 AM' },
  { value: '08:00', label: '8 AM' },
  { value: '09:00', label: '9 AM' },
];

function QuietHoursSection({
  account,
  onUpdate,
}: {
  account: AccountSettings;
  onUpdate: (patch: Partial<AccountSettings>) => void;
}) {
  const enabled = Boolean(account.quietHoursStart);
  return (
    <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">Quiet hours</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Pause push alerts during these hours.</p>
        </div>
        <Toggle
          checked={enabled}
          label="Quiet hours"
          onChange={(next) =>
            onUpdate({
              quietHoursStart: next ? '21:00' : undefined,
              quietHoursEnd: next ? '07:00' : undefined,
            })
          }
        />
      </div>
      {enabled ? (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Start</p>
            <div className="flex flex-wrap gap-1.5">
              {QUIET_START_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={cn(
                    'min-h-9 rounded-xl px-3 text-xs font-bold transition',
                    account.quietHoursStart === opt.value
                      ? 'bg-orange-500 text-navy-900'
                      : 'border border-border bg-card-muted text-muted-foreground',
                  )}
                  onClick={() => onUpdate({ quietHoursStart: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-semibold text-muted-foreground">End</p>
            <div className="flex flex-wrap gap-1.5">
              {QUIET_END_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={cn(
                    'min-h-9 rounded-xl px-3 text-xs font-bold transition',
                    account.quietHoursEnd === opt.value
                      ? 'bg-orange-500 text-navy-900'
                      : 'border border-border bg-card-muted text-muted-foreground',
                  )}
                  onClick={() => onUpdate({ quietHoursEnd: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

function InstallAppSection() {
  if (isStandalone()) return null;
  return (
    <section className="overflow-hidden rounded-[1.75rem] border border-orange-500/25 bg-gradient-to-br from-orange-500/8 to-card p-4 shadow-sm">
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-text">Install app</p>
      <p className="mt-1 text-sm font-extrabold text-foreground">Add AskAlert to your home screen</p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Works faster, opens instantly, and shows push alerts even when your browser is closed.
      </p>
      <div className="mt-3 space-y-2 rounded-2xl bg-card-muted p-3 text-xs text-muted-foreground">
        <p className="font-semibold text-foreground">On Android / Chrome</p>
        <p>Tap the menu (⋮) → <em>Add to Home screen</em></p>
        <p className="mt-2 font-semibold text-foreground">On iPhone / Safari</p>
        <p>Tap Share → <em>Add to Home Screen</em> → Add</p>
      </div>
    </section>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const options: Array<{ value: Theme; label: string }> = [
    { value: 'light', label: 'Light' },
    { value: 'system', label: 'System' },
    { value: 'dark', label: 'Dark' },
  ];
  return (
    <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
      <h2 className="text-sm font-bold text-foreground">Appearance</h2>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={cn(
              'min-h-11 rounded-2xl text-sm font-bold transition',
              theme === option.value
                ? 'border border-orange-500 bg-orange-500/10 text-navy-900 dark:text-surface'
                : 'border border-border bg-card-muted text-muted-foreground',
            )}
            onClick={() => setTheme(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </section>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-7 w-12 shrink-0 rounded-full transition',
        checked ? 'bg-orange-500' : 'bg-border',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 size-6 rounded-full bg-surface shadow transition',
          checked ? 'left-[1.35rem]' : 'left-0.5',
        )}
      />
    </button>
  );
}
