'use client';

import { useEffect, useState } from 'react';
import { FACE_CHECK_MODES, canSaveFaceCheckMode, type FaceCheckMode } from '@askalert/db';
import { adminBrowserClient } from '../lib/supabase-browser';
import {
  DEFAULT_VERIFICATION_SETTINGS,
  loadVerificationSettings,
  saveVerificationSetting,
  type VerificationRulesClient,
  type VerificationSettings,
} from '../lib/verification-rules';

const MODE_LABEL: Record<FaceCheckMode, { title: string; detail: string }> = {
  manual: {
    title: 'A person checks the face',
    detail: 'An admin compares the live face with the ID photo.',
  },
  auto: {
    title: 'Automatic face match',
    detail: 'Not available yet.',
  },
};

/** Super admin only. Both settings default to the safe choice. */
export function VerificationSettingsPanel({ locked }: { locked: boolean }) {
  const [settings, setSettings] = useState<VerificationSettings>(DEFAULT_VERIFICATION_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) {
      setNotice('Supabase is not configured, so these settings are not saved.');
      return;
    }
    void loadVerificationSettings(client).then((result) => {
      if (result.ok) {
        setSettings(result.value);
        setLoaded(true);
      } else {
        setNotice(result.error);
      }
    });
  }, []);

  async function save(
    setting: Parameters<typeof saveVerificationSetting>[1],
    next: VerificationSettings,
  ) {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) return;
    setBusy(true);
    const result = await saveVerificationSetting(client, setting);
    setBusy(false);
    if (result.ok) {
      setSettings(next);
      setNotice('Saved.');
    } else {
      setNotice(result.error);
    }
  }

  const disabled = locked || busy || !loaded;

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Vendor identity checks</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Only a super admin can change these.
          {locked ? ' Your role can only read them.' : ''}
        </p>
      </div>

      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-5"
          checked={settings.identityCheckEnabled}
          disabled={disabled}
          onChange={(event) =>
            void save(
              { key: 'verification.identity_check_enabled', enabled: event.target.checked },
              { ...settings, identityCheckEnabled: event.target.checked },
            )
          }
        />
        <span>
          <span className="block font-semibold">Check ID numbers and faces with Bytid</span>
          <span className="block text-muted-foreground">
            Off by default, and it costs nothing while off. Vendors take a live photo with their
            camera when they sign up, and an admin confirms each ID by hand.
          </span>
          <span className="mt-1 block text-muted-foreground">
            When it is on, vendors skip that photo. They must finish a short face check with Bytid
            before they can submit. Each check is billed. If the face does not match, the vendor
            can try once more. After that, they can still submit, and an admin decides by hand.
            You can switch it off at any time. A vendor who already finished the check does not
            have to do the camera photo.
          </span>
        </span>
      </label>

      <label className="flex min-h-11 items-start gap-3 rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-5"
          checked={settings.identityKillSwitch}
          disabled={disabled}
          onChange={(event) =>
            void save(
              { key: 'verification.identity_kill_switch', enabled: event.target.checked },
              { ...settings, identityKillSwitch: event.target.checked },
            )
          }
        />
        <span>
          <span className="block font-semibold">Emergency kill switch: route all face checks to manual review</span>
          <span className="block text-muted-foreground">
            Use this if BytID is down or misbehaving. While on, no calls are sent to BytID and
            every vendor is routed straight to manual admin review without being blocked.
          </span>
        </span>
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-bold text-foreground">Live face check</legend>
        {FACE_CHECK_MODES.map((mode) => {
          const allowed = canSaveFaceCheckMode(mode);
          return (
            <label key={mode} className="flex min-h-11 items-start gap-3 text-sm text-foreground">
              <input
                type="radio"
                name="face-check-mode"
                className="mt-0.5 size-5"
                checked={settings.faceCheckMode === mode}
                disabled={disabled || !allowed}
                onChange={() =>
                  void save(
                    { key: 'verification.face_check_mode', mode },
                    { ...settings, faceCheckMode: mode },
                  )
                }
              />
              <span>
                <span className="block font-semibold">{MODE_LABEL[mode].title}</span>
                <span className="block text-muted-foreground">{MODE_LABEL[mode].detail}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {notice ? (
        <p className="text-sm font-medium text-foreground" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
