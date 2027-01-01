'use client';

/**
 * Settings, Website (H22, migration 555): the contact details the public site shows, the hero ask box's message and the floating
 * WhatsApp button, with a preview of the footer and the button before saving. Super and operations admins edit; other staff read.
 * The switches are turned on and off here too, with a reason, through the same admin_set_feature_switch as the Features list.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { CONTACT_FIELDS, HIDE_PAGES, SOCIAL_FIELDS, fieldProblem, toInternational, websiteSettingsSchema, type WebsiteSettings } from '../lib/website';
import { useAdminStore } from '../lib/admin-store';
import { LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

type Draft = Record<string, string>;
type Switch = keyof WebsiteSettings['switches'];

const TEXT_KEYS = [...CONTACT_FIELDS.map((f) => f.key), ...SOCIAL_FIELDS.map((f) => f.key), 'hero_message', 'fab_text', 'fab_message'] as const;
const SWITCH_ROWS: { key: Switch; label: string }[] = [
  { key: 'floating_whatsapp_enabled', label: 'Floating WhatsApp button' },
  { key: 'install_prompt_enabled', label: 'Install AskAlert pull-up' },
  { key: 'newsletter_enabled', label: 'Newsletter box' },
  { key: 'contact_draft_banner', label: 'DRAFT notice on the Contact page' },
  { key: 'buyer_banner_art', label: 'Picture behind the buyer home banner' },
];

const SAVE_ERRORS: Record<string, string> = {
  permission_denied: 'Only a super admin or an operations admin can save these.',
  phone_invalid: 'One of the phone numbers is not a phone number.',
  check_violation: 'One field is not in the right form. Look at the red notes.',
};
const SWITCH_ERRORS: Record<string, string> = {
  newsletter_needs_address: 'Save the office address first. Every newsletter email must carry it.',
  newsletter_needs_check: 'Press Check and turn on: the mail setup must be checked in the last 10 minutes.',
  newsletter_mail_missing: 'The last check found missing mail settings. Ask the owner to set them, then check again.',
};

function toDraft(s: WebsiteSettings): Draft {
  const d: Draft = {};
  for (const k of TEXT_KEYS) d[k] = String(s[k as keyof WebsiteSettings] ?? '');
  return d;
}

function reasonOf(message: string | undefined, table: Record<string, string>, fallback: string): string {
  const hit = Object.keys(table).find((k) => (message ?? '').includes(k));
  return (hit && table[hit]) || fallback;
}

export function WebsitePreview({ draft, side, motion }: { draft: Draft; side: 'left' | 'right'; motion: boolean }) {
  const phone = toInternational(draft.phone ?? '');
  const wa = toInternational(draft.whatsapp ?? '');
  const lines = [
    draft.legal_name, draft.rc_number ? `RC ${draft.rc_number.replace(/^(RC|BN)\s*/i, '')}` : '', draft.office_address,
    wa ? `WhatsApp ${wa}` : '', phone ? `Call ${phone}` : '', draft.support_email, draft.opening_hours, draft.reply_time,
  ].filter((l): l is string => Boolean(l && l.trim()));
  const socials = SOCIAL_FIELDS.filter((f) => (draft[f.key] ?? '').trim()).map((f) => f.label);
  return (
    <div className="relative overflow-hidden rounded-2xl bg-navy-950 p-5 text-surface" aria-label="Preview of the footer contact column and the button">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">Contact</p>
      <ul className="mt-2 space-y-1 text-sm text-surface/85">
        {lines.map((l) => <li key={l}>{l}</li>)}
        {socials.length ? <li>{socials.join(' · ')}</li> : null}
        {!lines.length && !socials.length ? <li>The column is hidden while every field is empty.</li> : null}
      </ul>
      <div className={`mt-6 flex ${side === 'left' ? 'justify-start' : 'justify-end'}`}>
        <span className={`inline-flex min-h-12 items-center gap-2 rounded-full bg-success px-4 text-sm font-bold text-navy-950 ${motion ? 'shadow-[0_0_0_8px_color-mix(in_srgb,var(--success)_25%,transparent)]' : ''}`}>
          {draft.fab_text || 'Ask on WhatsApp'}
        </span>
      </div>
      <p className="mt-2 text-xs text-surface/70">Opens WhatsApp with: “{(draft.fab_message || draft.hero_message || '').trim() || 'Hi AskAlert, I need help.'}”</p>
    </div>
  );
}

export function WebsiteSettingsPanel() {
  const { role } = useAdminStore();
  const [data, setData] = useState<WebsiteSettings | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [delay, setDelay] = useState(3);
  const [motion, setMotion] = useState(true);
  const [hide, setHide] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice({ ok: false, text: 'Sign in required.' });
    const res = await adminRpc(client, 'admin_website_settings');
    const parsed = websiteSettingsSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setNotice({ ok: false, text: 'Could not read the website settings. Is migration 555 applied?' });
    setData(parsed.data);
    setDraft(toDraft(parsed.data));
    setSide(parsed.data.fab_side);
    setDelay(parsed.data.fab_delay);
    setMotion(parsed.data.fab_motion);
    setHide(parsed.data.fab_hide);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const problems = useMemo(() => Object.fromEntries(TEXT_KEYS.map((k) => [k, fieldProblem(k, draft[k] ?? '')])), [draft]);
  const changes = useMemo(() => {
    if (!data) return {};
    const out: Record<string, unknown> = {};
    for (const k of TEXT_KEYS) if ((draft[k] ?? '').trim() !== String(data[k as keyof WebsiteSettings] ?? '').trim()) out[k] = (draft[k] ?? '').trim();
    if (side !== data.fab_side) out.fab_side = side;
    if (delay !== data.fab_delay) out.fab_delay = delay;
    if (motion !== data.fab_motion) out.fab_motion = motion;
    if ([...hide].sort().join() !== [...data.fab_hide].sort().join()) out.fab_hide = hide;
    return out;
  }, [data, draft, side, delay, motion, hide]);

  if (!data) return notice ? <Notice tone="warning">{notice.text}</Notice> : <LoadingRows rows={6} label="Loading website settings" />;
  const editable = data.can_edit;
  const hasProblem = Object.values(problems).some(Boolean);
  const count = Object.keys(changes).length;

  async function save() {
    const client = adminBrowserClient();
    if (!client || !count) return;
    setBusy(true);
    const res = await adminRpc<{ ok: boolean; changed?: boolean }>(client, 'admin_save_website_settings', { p: changes });
    setBusy(false);
    if (res.error) return setNotice({ ok: false, text: reasonOf(res.error.message, SAVE_ERRORS, 'That could not be saved. Nothing changed.') });
    setNotice({ ok: true, text: 'Saved. The public site shows it within 5 minutes.' });
    await load();
  }

  async function flip(key: Switch, on: boolean) {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const res = await adminRpc(client, 'admin_set_feature_switch', { p_key: key, p_enabled: on, p_reason: reason.trim() });
    setBusy(false);
    if (res.error) return setNotice({ ok: false, text: reasonOf(res.error.message, SWITCH_ERRORS, 'That switch could not be changed. Only a super admin can change switches.') });
    setReason('');
    setNotice({ ok: true, text: `${SWITCH_ROWS.find((r) => r.key === key)?.label} is now ${on ? 'on' : 'off'}.` });
    await load();
  }

  async function checkNewsletter() {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const { data: reply, error } = await client.functions.invoke('newsletter', { body: { action: 'check' } });
    setBusy(false);
    const parsed = (reply ?? {}) as { ready?: boolean; missing?: string[] };
    if (error || typeof parsed.ready !== 'boolean') return setNotice({ ok: false, text: 'The mail check could not run. Is the newsletter function deployed?' });
    if (!parsed.ready) return setNotice({ ok: false, text: `Not ready. Missing: ${(parsed.missing ?? []).join(', ')}. The switch stays off.` });
    await flip('newsletter_enabled', true);
  }

  const field = (key: string, label: string, hint?: string, long = false) => {
    const problem = problems[key] ?? undefined;
    if (!editable) return <p key={key} className="text-sm"><span className="font-semibold">{label}: </span><span className="break-all">{draft[key] || 'Not set'}</span></p>;
    if (long) {
      return (
        <label key={key} className="block text-sm font-medium">
          {label}
          <textarea className="mt-1 block min-h-20 w-full rounded-xl border border-border bg-card p-3 font-normal" maxLength={300} value={draft[key] ?? ''} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} aria-describedby={`${key}-note`} />
          <span id={`${key}-note`} className={`mt-1 block text-xs ${problem ? 'font-semibold text-danger' : 'text-muted-foreground'}`}>{problem ?? hint ?? `${(draft[key] ?? '').length} of 300 characters`}</span>
        </label>
      );
    }
    return <Input key={key} label={label} hint={hint} error={problem ?? undefined} value={draft[key] ?? ''} maxLength={200} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />;
  };

  return (
    <div className="space-y-4">
      {notice ? <Notice tone={notice.ok ? 'success' : 'warning'}>{notice.text}</Notice> : null}
      {!editable ? <Notice tone="warning">Only a super admin or an operations admin can change these. You can read them.</Notice> : null}

      <Panel title="Website switches" description="Each one starts off, except the DRAFT notice. A reason of 5 characters or more is needed to change one. Only a super admin can change them.">
        <ul className="space-y-2">
          {SWITCH_ROWS.map((row) => {
            const on = data.switches[row.key];
            const newsletterOn = row.key === 'newsletter_enabled' && !on;
            return (
              <li key={row.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
                <span className="text-sm font-semibold">{row.label}</span>
                <span className="flex items-center gap-2">
                  <StatusBadge status={on ? 'active' : 'off'}>{on ? 'On' : 'Off'}</StatusBadge>
                  {role === 'super_admin' ? (
                    <Button type="button" variant="secondary" className="min-h-11" disabled={busy || reason.trim().length < 5} onClick={() => void (newsletterOn ? checkNewsletter() : flip(row.key, !on))}>
                      {newsletterOn ? 'Check and turn on' : on ? 'Turn off' : 'Turn on'}
                    </Button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
        {role === 'super_admin' ? <div className="mt-3"><Input label="Reason for the change" hint="At least 5 characters. Saved in the audit log." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></div> : null}
      </Panel>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          <Panel title="Website contact" description="Shown in the footer, on the Contact page and in the WhatsApp links. An empty field is hidden on the site. Terms and Privacy are not changed here.">
            <div className="grid gap-3 sm:grid-cols-2">
              {CONTACT_FIELDS.map((f) => field(f.key, f.label, 'hint' in f ? f.hint : undefined, f.key === 'office_address'))}
            </div>
          </Panel>
          <Panel title="Social links" description="Full links starting with https://. Empty ones are hidden.">
            <div className="grid gap-3 sm:grid-cols-2">{SOCIAL_FIELDS.map((f) => field(f.key, f.label))}</div>
          </Panel>
          <Panel title="Hero ask box and floating button" description="The ask box sends what the visitor typed. When the box is empty, it sends the default message.">
            <div className="grid gap-3 sm:grid-cols-2">
              {field('hero_message', 'Ask box default message', undefined, true)}
              {field('fab_message', 'Floating button message', 'Empty: the button uses the ask box message.', true)}
              {field('fab_text', 'Floating button words', 'Shown for a few seconds, then the button folds to a circle.')}
              {editable ? (
                <label className="flex flex-col gap-1.5 text-sm font-medium">
                  Show the button after ({delay} seconds)
                  <input type="range" min={0} max={20} step={1} value={delay} onChange={(e) => setDelay(Number(e.target.value))} className="min-h-11 accent-orange-500" />
                </label>
              ) : <p className="text-sm"><span className="font-semibold">Show after: </span>{delay} seconds</p>}
              <fieldset className="text-sm" disabled={!editable}>
                <legend className="font-medium">Side of the screen</legend>
                <div className="mt-1 flex gap-2">
                  {(['left', 'right'] as const).map((s) => (
                    <label key={s} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3"><input type="radio" name="fab-side" checked={side === s} onChange={() => setSide(s)} />{s === 'left' ? 'Left' : 'Right'}</label>
                  ))}
                </div>
              </fieldset>
              <label className="inline-flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={motion} disabled={!editable} onChange={(e) => setMotion(e.target.checked)} />Soft pulse ring (never for visitors who turned off motion)</label>
              <fieldset className="text-sm sm:col-span-2" disabled={!editable}>
                <legend className="font-medium">Hide the button on</legend>
                <p className="text-xs text-muted-foreground">It never shows on sign-in, checkout, Terms or Privacy.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {HIDE_PAGES.map((p) => (
                    <label key={p.path} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3">
                      <input type="checkbox" checked={hide.includes(p.path)} onChange={(e) => setHide(e.target.checked ? [...hide, p.path] : hide.filter((h) => h !== p.path))} />{p.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </Panel>
          {editable ? (
            <div className="sticky bottom-3 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm">
              <Button type="button" className="min-h-11" disabled={busy || !count || hasProblem} onClick={() => void save()}>{count ? `Save ${count} change${count === 1 ? '' : 's'}` : 'No change to save'}</Button>
              {count ? <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => void load()}>Undo changes</Button> : null}
              {hasProblem ? <span className="text-sm font-semibold text-danger">Fix the fields marked in red first.</span> : null}
            </div>
          ) : null}
        </div>
        <div className="xl:sticky xl:top-4 xl:self-start">
          <Panel title="Preview" description="How the footer column and the button look with what is typed now, before it is saved.">
            <WebsitePreview draft={draft} side={side} motion={motion} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
