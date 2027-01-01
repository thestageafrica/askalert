'use client';

import { useEffect, useState } from 'react';
import { Button, Sheet, cn, useTheme, type Theme } from '@askalert/ui';
import { useAuth } from '../../../lib/auth/auth-provider';
import { hasTwoFactor } from '../../auth/two-factor-banner';
import { WhatsAppNumberSection } from '../../auth/whatsapp-number-section';
import { InstallSteps, isInstalled } from '../install-steps';
import { PANEL, Row, RowCard } from '../settings-parts';

const THEMES: readonly { value: Theme; label: string }[] = [{ value: 'light', label: 'Light' }, { value: 'system', label: 'System' }, { value: 'dark', label: 'Dark' }];

function AppearanceRow() {
  const { theme, setTheme } = useTheme();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 py-2">
      <p className="text-sm font-bold text-foreground">Appearance</p>
      <div role="group" aria-label="Appearance" className="flex gap-1.5">
        {THEMES.map((option) => (
          <button key={option.value} type="button" aria-pressed={theme === option.value} onClick={() => setTheme(option.value)}
            className={cn('min-h-11 rounded-full border px-3.5 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
              theme === option.value ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground')}>{option.label}</button>
        ))}
      </div>
    </li>
  );
}

export function DeleteSheet({ open, onClose, onConfirm, busy, error }: { open: boolean; onClose: () => void; onConfirm: () => void; busy: boolean; error: string | null }) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }} title="Delete your account?">
      <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p>This sends a deletion request. Nothing is deleted at once, and you can still sign in until it is done.</p>
        <p><strong className="text-foreground">Kept:</strong> what open disputes and the law need, such as payment and booking records.</p>
        <p><strong className="text-foreground">Removed:</strong> the rest of your account, after we have checked the request.</p>
        {error ? <p role="alert" className="font-semibold text-danger">{error}</p> : null}
      </div>
      <div className="mt-4 flex flex-col gap-2">
        <button type="button" disabled={busy} onClick={onConfirm}
          className="min-h-12 rounded-full border border-notice-danger-border bg-notice-danger px-4 text-sm font-bold text-notice-danger-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:opacity-60">
          {busy ? 'Sending…' : 'Yes, request deletion'}
        </button>
        <Button type="button" variant="secondary" className="min-h-12" onClick={onClose}>Keep my account</Button>
      </div>
    </Sheet>
  );
}

export function SettingsTab({ audience }: { audience: 'buyer' | 'vendor' }) {
  const { user, requestDeletion, supabaseConfigured } = useAuth();
  const [installed, setInstalled] = useState(true);
  const [sheet, setSheet] = useState<'install' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  useEffect(() => setInstalled(isInstalled()), []);
  const base = audience === 'vendor' ? '/vendor/account' : '/app/account';
  const remove = async () => {
    setBusy(true);
    setError(null);
    const result = await requestDeletion();
    setBusy(false);
    if (result.error) return setError('We could not send your request. Nothing was changed. Try again.');
    setSent(true);
    setSheet(null);
  };
  return (
    <>
      {user && !hasTwoFactor(user.factors) ? (
        <section aria-label="2-step sign-in" className={cn(PANEL, 'flex items-center justify-between gap-3 border-2 border-orange-500 p-4')}>
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-foreground">Turn on 2-step sign-in</p>
            <p className="text-xs text-muted-foreground">Protects your account and refunds</p>
          </div>
          <Button href={`${base}/security/#two-factor`} className="min-h-11 shrink-0">Set up</Button>
        </section>
      ) : null}
      <RowCard label="Settings">
        <AppearanceRow />
        <li className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2 text-sm"><span className="font-bold text-foreground">Language</span><span className="text-muted-foreground">English</span></li>
        {supabaseConfigured ? <Row icon="legal" label="Security" note="Password, 2-step sign-in and devices" href={`${base}/security/`} /> : null}
        {supabaseConfigured ? <Row icon="person" label="Blocked people" note="Who cannot write to you" href={`${base}/blocked/`} /> : null}
        {supabaseConfigured ? <WhatsAppNumberSection look="row" /> : null}
        {installed ? null : <Row icon="plus" label="Add AskAlert to home screen" note="Opens faster, and alerts reach you" onClick={() => setSheet('install')} />}
        <Row icon="legal" label="Privacy policy" href="/privacy/" />
        <Row icon="legal" label="Terms" href="/terms/" />
      </RowCard>
      {supabaseConfigured ? (
        <section aria-label="Delete my account" className="rounded-[1.25rem] border border-notice-danger-border bg-notice-danger p-4">
          {sent ? <p role="status" className="text-sm font-semibold text-notice-danger-text">Deletion requested. We will process it and email you when it is done.</p> : (
            <button type="button" onClick={() => setSheet('delete')} className="flex min-h-11 w-full items-center justify-between text-left text-sm font-bold text-notice-danger-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              Delete my account<span aria-hidden className="text-lg leading-none">›</span>
            </button>
          )}
        </section>
      ) : null}
      <DeleteSheet open={sheet === 'delete'} busy={busy} error={error} onClose={() => setSheet(null)} onConfirm={() => void remove()} />
      <Sheet open={sheet === 'install'} onOpenChange={(open) => { if (!open) setSheet(null); }} title="Add AskAlert to your home screen"><InstallSteps /></Sheet>
    </>
  );
}
