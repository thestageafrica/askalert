'use client';

import { useEffect, useState } from 'react';
import { adminBrowserClient } from '../lib/supabase-browser';
import { loadVendorStatusEmail, saveVendorStatusEmail } from '../lib/notification-settings';
import type { VerificationRulesClient } from '../lib/verification-rules';

/** Super admin only. Off by default. In-app notifications are always on. */
export function VendorStatusEmailPanel({ locked }: { locked: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) {
      setNotice('Supabase is not configured, so this setting is not saved.');
      return;
    }
    void loadVendorStatusEmail(client).then((result) => {
      if (result.ok) {
        setEnabled(result.value);
        setLoaded(true);
      } else {
        setNotice(result.error);
      }
    });
  }, []);

  async function save(next: boolean) {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) return;
    setBusy(true);
    const result = await saveVendorStatusEmail(client, next);
    setBusy(false);
    if (result.ok) {
      setEnabled(next);
      setNotice('Saved.');
    } else {
      setNotice(result.error);
    }
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Vendor status emails</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Only a super admin can change this.
          {locked ? ' Your role can only read it.' : ''}
        </p>
      </div>

      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-5"
          checked={enabled}
          disabled={locked || busy || !loaded}
          onChange={(event) => void save(event.target.checked)}
        />
        <span>
          <span className="block font-semibold">Email vendors when their status changes</span>
          <span className="block text-muted-foreground">
            Off by default. Vendors always get an in-app notification. When this is on, they also get
            an email in the same style as the sign-in emails. It follows each vendor&apos;s notification
            choices and quiet hours (9pm to 7am Lagos time), and it only goes to a verified email
            address.
          </span>
        </span>
      </label>

      {notice ? (
        <p className="text-sm font-medium text-foreground" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
