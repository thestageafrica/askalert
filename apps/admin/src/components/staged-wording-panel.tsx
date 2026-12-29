'use client';

import { Gate } from './gate';
import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import type { AdminRpcClient } from '@askalert/db';
import { fetchPaymentProviderSettings, type PaymentsAdminState } from '../lib/payments-admin';
import { adminRpc } from '../lib/admin-rpc';
import { stagedPayoutSchema } from '../lib/staged-payout';
import { adminBrowserClient } from '../lib/supabase-browser';
import { PARTS_SWITCH, TRANSFER_SWITCH } from '../lib/wording/payment-switches';
import {
  STAGED_WORDING_KEY,
  STAGED_WORDING_PHRASE,
  defaultStatus,
  formatChanged,
  loadSwitchStatus,
  saveStagedWording,
  stagedPhraseMatches,
  type SwitchStatus,
} from '../lib/global-switches';
import type { VerificationRulesClient } from '../lib/verification-rules';

/**
 * Super admin only. The staged payout wording switch. It changes wording only: it does not turn staged payouts on, and this
 * card never writes a payment flag. The real payment switches are shown below it as read-only lines.
 */
export function StagedWordingPanel({ locked }: { locked: boolean }) {
  const [status, setStatus] = useState<SwitchStatus>(defaultStatus(STAGED_WORDING_KEY));
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [confirmOff, setConfirmOff] = useState(false);
  const [payments, setPayments] = useState<PaymentsAdminState | null>(null);
  const [partsOn, setPartsOn] = useState<boolean | undefined>(undefined);

  async function refresh() {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) {
      setNotice('Supabase is not configured, so this setting is not saved.');
      return;
    }
    const result = await loadSwitchStatus(client);
    if (result.ok) {
      setStatus(result.value[STAGED_WORDING_KEY] ?? defaultStatus(STAGED_WORDING_KEY));
      setLoaded(true);
    } else {
      setNotice(result.error);
    }
  }

  useEffect(() => {
    void refresh();
    const raw = adminBrowserClient() as unknown as AdminRpcClient | null;
    if (raw) void fetchPaymentProviderSettings(raw).then(setPayments);
    const db = adminBrowserClient();
    if (db) void adminRpc(db, 'admin_get_staged_payout').then(({ data }) => setPartsOn(stagedPayoutSchema.safeParse(data).data?.on));
  }, []);

  async function save(next: boolean) {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) return;
    setBusy(true);
    const result = await saveStagedWording(client, next);
    setBusy(false);
    if (result.ok) {
      setTyped('');
      setConfirmOff(false);
      setNotice('Saved. Pages and emails pick it up within a minute.');
      await refresh();
    } else {
      setNotice(result.error);
    }
  }

  const line = (label: string, value: string) => (
    <li className="flex min-h-11 items-center justify-between gap-3 border-t border-border py-2 text-sm first:border-t-0">
      <span className="text-foreground">{label}</span>
      <span className="font-semibold text-muted-foreground">{value}</span>
    </li>
  );
  const yesNo = (value: boolean | undefined) => (value === undefined ? 'Not loaded' : value ? 'On' : 'Off');

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Staged payout wording</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          This changes wording only. It does not turn staged payouts on. Turn it on only after the payment switches are live,
          Flutterwave&apos;s written confirmation is in hand and the legal opinion is in hand.
        </p>
        <p className="mt-1 text-sm text-muted-foreground">Only a super admin can change this.{locked ? ' Your role can only read it.' : ''}</p>
      </div>

      <p className="text-sm text-foreground" role="status">
        <span className="font-semibold">{status.enabled ? 'On: the site and emails show the staged wording.' : 'Off: the site and emails show the neutral wording.'}</span>
        <span className="block text-muted-foreground">{loaded ? formatChanged(status) : 'Loading…'}</span>
      </p>

      {!locked && loaded && !status.enabled ? (
        <div className="space-y-3">
          <Input
            label={`Type ${STAGED_WORDING_PHRASE} to turn it on`}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
          />
          <Gate rpc="set_staged_wording"><Button disabled={busy || !stagedPhraseMatches(typed)} onClick={() => void save(true)}>
            Turn on staged payout wording
          </Button></Gate>
        </div>
      ) : null}

      {!locked && loaded && status.enabled ? (
        confirmOff ? (
          <div className="space-y-3">
            <p className="text-sm font-medium text-foreground">Turn the staged wording off? The site and emails go back to the neutral wording.</p>
            <div className="flex flex-wrap gap-3">
              <Gate rpc="set_staged_wording"><Button disabled={busy} onClick={() => void save(false)}>
                Yes, turn it off
              </Button></Gate>
              <Button variant="secondary" disabled={busy} onClick={() => setConfirmOff(false)}>
                Keep it on
              </Button>
            </div>
          </div>
        ) : (
          <Gate rpc="set_staged_wording"><Button variant="secondary" disabled={busy} onClick={() => setConfirmOff(true)}>
            Turn off staged payout wording
          </Button></Gate>
        )
      ) : null}

      {notice ? (
        <p className="text-sm font-medium text-foreground" role="status">
          {notice}
        </p>
      ) : null}

      <div>
        <h3 className="text-sm font-bold text-foreground">The real payment switches (read only)</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          These are not changed here. They are set under Features, in the payments console and in the project secrets.
        </p>
        <ul className="mt-2">
          {line(`${PARTS_SWITCH.label} (${PARTS_SWITCH.link})`, yesNo(partsOn))}
          {line(`${TRANSFER_SWITCH.label} (payments console)`, yesNo(payments?.strategyEnabled))}
          {line('Sandbox mode (payments console)', yesNo(payments?.sandbox))}
          {line('Flutterwave written confirmation on file', yesNo(payments?.flutterwaveHoldConfirmed))}
          {line('Legal opinion on file', yesNo(payments?.legalOpinionOnFile))}
          {line('ESCROW_ENABLED, ESCROW_LIVE, ESCROW_PROVIDER, ESCROW_PARTNER_*', 'Secret, not readable here')}
        </ul>
      </div>
    </section>
  );
}
