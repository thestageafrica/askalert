'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { findBanks } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import { PAYOUT_FEE_SENTENCE } from '../../lib/vendor/earnings-remote';
import { BankAccountCard } from './bank-account-card';
import { FreshCheckFields, NO_PROOF } from '../auth/fresh-check';
import { CheckIcon, ClockIcon, ShieldAlertIcon } from '../support/icons';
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
  const [proof, setProof] = useState(NO_PROOF);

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
    const r = await confirmBankAccount(client, found.check_id, number, proof);
    setBusy(false);
    if (!r.ok) {
      setMessage(bankErrorText(r.code));
      return;
    }
    setProof(NO_PROOF);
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
      <div className="mx-auto max-w-md space-y-4 p-4">
        <Skeleton className="aspect-[1.586/1] w-full rounded-[1.5rem]" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const pausedUntil = state.account?.paused_until ?? null;
  const approved = state.review?.status === 'approved' && !state.review.expired;
  const pendingReview = state.review?.status === 'pending_review';

  // The card at the top shows what is true now, or a preview of what the vendor is adding.
  const typing = Boolean(bank) || number.length > 0 || Boolean(found);
  const card = typing ? (
    <BankAccountCard
      status="preview"
      bankName={bank?.name ?? null}
      last4={numberOk ? number.slice(-4) : null}
      holderName={found?.account_name ?? null}
    />
  ) : state.account ? (
    <BankAccountCard
      status={pausedUntil ? 'paused' : 'confirmed'}
      bankName={state.account.bank_name}
      last4={state.account.last4}
      holderName={state.account.account_name}
    />
  ) : pendingReview && state.review ? (
    <BankAccountCard status="review" bankName={state.review.bank_name} last4={state.review.last4} holderName={state.review.resolved_name} />
  ) : (
    <BankAccountCard status="empty" />
  );

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5 p-4">
      <header>
        <h1 className="text-xl font-extrabold text-foreground">Bank account for earnings</h1>
        <p className="mt-1 text-sm text-muted-foreground">This is where AskAlert sends what you earn.</p>
        <p className="mt-1 text-sm text-muted-foreground">{PAYOUT_FEE_SENTENCE}</p>
      </header>

      {card}

      {notice ? (
        <p role="status" className="flex gap-2 rounded-xl border border-success/40 bg-success/10 p-3 text-sm text-foreground">
          <CheckIcon size={18} className="mt-0.5 shrink-0 text-success" />
          <span>{notice}</span>
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="flex gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-foreground">
          <ShieldAlertIcon size={18} className="mt-0.5 shrink-0 text-danger" />
          <span>{message}</span>
        </p>
      ) : null}

      {state.account && pausedUntil ? (
        <section className="rounded-xl border border-warning/50 bg-warning/10 p-4 text-sm text-foreground">
          <p className="flex gap-2">
            <ClockIcon size={18} className="mt-0.5 shrink-0" />
            <span>
              Payments to you are paused until {when(pausedUntil)} because this account was changed. If this was not you,
              tell us now.
            </span>
          </p>
          {askNotMe ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" className="min-h-11" loading={busy} onClick={() => void notMe()}>
                Yes, this was not me
              </Button>
              <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setAskNotMe(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={() => setAskNotMe(true)}>
              This was not me
            </Button>
          )}
        </section>
      ) : null}

      {pendingReview ? (
        <p className="rounded-xl border border-border bg-card-muted p-3 text-sm text-foreground">
          We are checking the account ending {state.review?.last4}. The name on it is not the same as your verified name.
        </p>
      ) : null}
      {state.review?.status === 'rejected' ? (
        <p className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-foreground">
          We could not approve the account ending {state.review.last4}. Use an account in your own name or your business name.
        </p>
      ) : null}
      {approved ? (
        <p className="rounded-xl border border-success/40 bg-success/10 p-3 text-sm text-foreground">
          The account ending {state.review?.last4} is approved. Choose the bank and enter the number again to finish.
        </p>
      ) : null}

      {!state.identity_ok ? (
        <p className="rounded-xl border border-border bg-card-muted p-3 text-sm text-foreground">
          Finish your identity check first. Then you can add your payout account.
        </p>
      ) : (
        <section aria-labelledby="add-title" className="flex flex-col gap-4 rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm">
          <h2 id="add-title" className="text-base font-extrabold text-foreground">
            {state.account ? 'Change account' : 'Add account'}
          </h2>

          <div className="flex flex-col gap-2">
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">1 · Bank</p>
            {bank ? (
              <div className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border bg-card-muted px-3 py-2 text-sm">
                <span className="font-bold text-foreground">{bank.name}</span>
                <Button size="md" variant="secondary" onClick={() => { setBank(null); startAgain(); }}>Change bank</Button>
              </div>
            ) : (
              <>
                <Input label="Bank" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your bank" autoComplete="off" />
                <ul className="flex flex-col gap-1">
                  {matches.map((b) => (
                    <li key={b.code}>
                      <button
                        type="button"
                        className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-left text-sm font-medium text-foreground hover:bg-card-muted"
                        onClick={() => setBank(b)}
                      >
                        {b.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">2 · Account number</p>
            <Input
              label="Account number"
              inputMode="numeric"
              maxLength={10}
              value={number}
              onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '')); setFound(null); }}
              autoComplete="off"
            />
          </div>

          {!found ? (
            <Button size="lg" variant="primary" disabled={!bank || !numberOk || busy} onClick={() => void check()}>
              {busy ? 'Checking…' : 'Check account'}
            </Button>
          ) : (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-card-muted p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">3 · Is this your account?</p>
              <p className="text-lg font-extrabold text-foreground">{found.account_name}</p>
              {found.match === 'review' ? (
                <p className="text-sm text-foreground">
                  This name is not the same as your verified name. If you say yes, we will check it before we use it.
                </p>
              ) : null}
              <FreshCheckFields value={proof} onChange={setProof} />
              <div className="flex gap-2">
                <Button size="lg" variant="primary" className="min-h-11" disabled={busy} onClick={() => void confirm()}>Yes, it is mine</Button>
                <Button size="lg" variant="secondary" className="min-h-11" disabled={busy} onClick={startAgain}>No</Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
