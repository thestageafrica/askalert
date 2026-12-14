'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { findBanks } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  bankErrorText,
  confirmBankAccount,
  getVendorBankState,
  listBanks,
  reportBankNotMe,
  resolveBankAccount,
  type BankResolve,
  type VendorBankState,
} from '../../lib/vendor/vendor-bank-remote';

type Bank = { code: string; name: string };

function when(iso: string): string {
  return new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export function PayoutAccountView() {
  const [state, setState] = useState<VendorBankState | null>(null);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [query, setQuery] = useState('');
  const [bank, setBank] = useState<Bank | null>(null);
  const [number, setNumber] = useState('');
  const [found, setFound] = useState<BankResolve | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [askNotMe, setAskNotMe] = useState(false);

  const reload = async () => {
    const client = authClient();
    if (!client) return;
    const r = await getVendorBankState(client);
    if (r.ok) setState(r.data);
    else setMessage(bankErrorText(r.code));
  };

  useEffect(() => {
    const client = authClient();
    if (!client) return;
    void reload();
    void listBanks(client).then((r) => {
      if (r.ok) setBanks(r.data);
    });
  }, []);

  const matches = useMemo(() => (bank ? [] : findBanks(banks, query, 6)), [banks, query, bank]);
  const numberOk = /^[0-9]{10}$/.test(number);

  const notMe = async () => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setMessage(null);
    const r = await reportBankNotMe(client);
    setBusy(false);
    setAskNotMe(false);
    if (!r.ok) {
      setMessage(bankErrorText(r.code));
      return;
    }
    setNotice('Thank you. Payments to you are paused for 7 days and our team will contact you.');
    await reload();
  };

  const check = async () => {
    const client = authClient();
    if (!client || !bank || !numberOk) return;
    setBusy(true);
    setMessage(null);
    setFound(null);
    const r = await resolveBankAccount(client, bank.code, number);
    setBusy(false);
    if (r.ok) setFound(r.data);
    else setMessage(bankErrorText(r.code));
  };

  const confirm = async () => {
    const client = authClient();
    if (!client || !found) return;
    setBusy(true);
    setMessage(null);
    const r = await confirmBankAccount(client, found.check_id, number);
    setBusy(false);
    if (!r.ok) {
      setMessage(bankErrorText(r.code));
      return;
    }
    setNumber('');
    setFound(null);
    setBank(null);
    setQuery('');
    setNotice(
      r.data.status === 'pending_review'
        ? 'We will check this account and tell you the result.'
        : r.data.paused_until
          ? `Saved. Payments to you are paused until ${when(r.data.paused_until)} because the account changed.`
          : 'Your bank account is saved.',
    );
    await reload();
  };

  const startAgain = () => {
    setFound(null);
    setNumber('');
  };

  if (!state) {
    return (
      <div className="mx-auto max-w-md p-4">
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const pausedUntil = state.account?.paused_until ?? null;
  const approved = state.review?.status === 'approved' && !state.review.expired;

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold text-foreground">Bank account for earnings</h1>

      {notice ? <p role="status" className="rounded-xl border border-border bg-surface p-3 text-sm">{notice}</p> : null}
      {message ? <p role="alert" className="rounded-xl border border-border bg-surface p-3 text-sm text-danger">{message}</p> : null}

      {state.account ? (
        <section className="rounded-xl border border-border bg-surface p-4 text-sm">
          <p className="font-medium text-foreground">{state.account.bank_name}</p>
          <p className="text-muted-foreground">{state.account.account_name}</p>
          <p className="text-muted-foreground">Account ending {state.account.last4}</p>
          {pausedUntil ? (
            <p className="mt-2 rounded-lg bg-surface-muted p-2">
              Payments to you are paused until {when(pausedUntil)} because this account was changed. If this was not you,
              tell us now.
            </p>
          ) : null}
          {pausedUntil ? (
            askNotMe ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" className="min-h-11" loading={busy} onClick={() => void notMe()}>
                  Yes, this was not me
                </Button>
                <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setAskNotMe(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button type="button" variant="secondary" className="mt-2 min-h-11" onClick={() => setAskNotMe(true)}>
                This was not me
              </Button>
            )
          ) : null}
        </section>
      ) : null}

      {state.review?.status === 'pending_review' ? (
        <p className="rounded-xl border border-border bg-surface p-3 text-sm">
          We are checking the account ending {state.review.last4}. The name on it is not the same as your verified name.
        </p>
      ) : null}
      {state.review?.status === 'rejected' ? (
        <p className="rounded-xl border border-border bg-surface p-3 text-sm">
          We could not approve the account ending {state.review.last4}. Use an account in your own name or your business name.
        </p>
      ) : null}
      {approved ? (
        <p className="rounded-xl border border-border bg-surface p-3 text-sm">
          The account ending {state.review?.last4} is approved. Choose the bank and enter the number again to finish.
        </p>
      ) : null}

      {!state.identity_ok ? (
        <p className="rounded-xl border border-border bg-surface p-3 text-sm">
          Finish your identity check first. Then you can add your payout account.
        </p>
      ) : (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-medium text-foreground">{state.account ? 'Change account' : 'Add account'}</h2>
          {bank ? (
            <div className="flex items-center justify-between rounded-xl border border-border bg-surface p-3 text-sm">
              <span>{bank.name}</span>
              <Button size="md" variant="secondary" onClick={() => { setBank(null); startAgain(); }}>Change bank</Button>
            </div>
          ) : (
            <>
              <Input label="Bank" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your bank" autoComplete="off" />
              <ul className="flex flex-col gap-1">
                {matches.map((b) => (
                  <li key={b.code}>
                    <button type="button" className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 text-left text-sm" onClick={() => setBank(b)}>
                      {b.name}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Input
            label="Account number"
            inputMode="numeric"
            maxLength={10}
            value={number}
            onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '')); setFound(null); }}
            autoComplete="off"
          />
          {!found ? (
            <Button size="lg" variant="primary" disabled={!bank || !numberOk || busy} onClick={() => void check()}>
              {busy ? 'Checking…' : 'Check account'}
            </Button>
          ) : (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
              <p className="text-sm text-muted-foreground">Is this your account?</p>
              <p className="text-lg font-semibold text-foreground">{found.account_name}</p>
              {found.match === 'review' ? (
                <p className="text-sm">
                  This name is not the same as your verified name. If you say yes, we will check it before we use it.
                </p>
              ) : null}
              <div className="flex gap-2">
                <Button size="lg" variant="primary" disabled={busy} onClick={() => void confirm()}>Yes, it is mine</Button>
                <Button size="lg" variant="secondary" disabled={busy} onClick={startAgain}>No</Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
