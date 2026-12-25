'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';

const listSchema = z.object({
  services: z.array(
    z.object({
      category_slug: z.string(),
      service_slug: z.string(),
      min_minor: z.number().int(),
      max_minor: z.number().int(),
      visit_only: z.boolean().optional(),
      share_pct: z.number().nullable().optional(),
      share_min_minor: z.number().int().nullable().optional(),
      min_tier: z.string().nullable().optional(),
    }),
  ),
  tiers: z.array(z.object({ category_slug: z.string(), service_slug: z.string(), tier: z.string(), min_minor: z.number().int(), max_minor: z.number().int() })),
  areas: z.array(z.object({ area_slug: z.string(), tier: z.string() })),
});
type FeeLimits = z.infer<typeof listSchema>;

const toMinor = (naira: string) => {
  const n = Number(naira.replace(/,/g, ''));
  return naira.trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

/** Lowest and highest inspection fee per service, optionally different for an area tier. */
export function FeeLimitsPanel({ locked }: { locked: boolean }) {
  const [data, setData] = useState<FeeLimits | null>(null);
  const [form, setForm] = useState({ category: '', service: '', tier: '', min: '', max: '', area: '', areaTier: '', reason: '' });
  const [rule, setRule] = useState({ key: '', visitOnly: false, share: '', smallest: '', tier: '' });
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value.trim() }));

  async function load() {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const res = await adminRpc(sb, 'admin_list_fee_limits');
    const parsed = listSchema.safeParse(res.data);
    if (!parsed.success) { setNotice('Could not load the fee limits.'); return; }
    setData(parsed.data);
  }

  async function run(fn: string, args: Record<string, unknown>) {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    setBusy(true);
    setNotice(null);
    const { error } = await adminRpc(sb, fn, args);
    setBusy(false);
    if (error) {
      setNotice(error.message.includes('permission_denied') ? 'Only operations or super admins can change this.' : 'Could not save. Check the values.');
      return;
    }
    setNotice('Saved. It applies to new quotes and new bookings.');
    await load();
  }

  function saveLimit() {
    const min = toMinor(form.min);
    const max = toMinor(form.max);
    if (!form.category || !form.service || min === null || max === null || max < min) {
      setNotice('Enter the category, service, and a lowest fee that is not above the highest.');
      return;
    }
    void run('admin_set_fee_limit', { p_category_slug: form.category, p_service_slug: form.service, p_tier: form.tier, p_min_minor: min, p_max_minor: max, p_reason: form.reason });
  }

  function pickService(key: string) {
    const s = data?.services.find((x) => `${x.category_slug}/${x.service_slug}` === key);
    setRule({
      key,
      visitOnly: s?.visit_only ?? false,
      share: s?.share_pct == null ? '' : String(s.share_pct),
      smallest: s?.share_min_minor == null ? '' : String(s.share_min_minor / 100),
      tier: s?.min_tier ?? '',
    });
  }

  function saveRule() {
    const [category, service] = rule.key.split('/');
    const share = rule.share.trim() === '' ? null : Number(rule.share);
    if (!category || !service || (share !== null && !(share >= 0 && share <= 100))) {
      setNotice('Pick a service, and a share between 0 and 100 or leave it empty.');
      return;
    }
    void run('admin_set_viewing_rules', {
      p_category_slug: category,
      p_service_slug: service,
      p_visit_only: rule.visitOnly,
      p_share_pct: share,
      p_share_min_minor: toMinor(rule.smallest),
      p_min_tier: rule.tier,
    });
  }

  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Inspection fee limits</h2>
        <p className="mt-1 text-xs text-muted-foreground">A vendor cannot quote a fee outside these limits. The seeded values are starting points to test.</p>
      </div>
      {data === null ? (
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => void load()}>Load fee limits</Button>
      ) : (
        <>
          <ul className="max-h-64 space-y-1 overflow-y-auto text-xs">
            {data.services.map((s) => (
              <li key={`${s.category_slug}/${s.service_slug}`}>{s.category_slug} / {s.service_slug}: {formatNairaFromKobo(s.min_minor)} to {formatNairaFromKobo(s.max_minor)}</li>
            ))}
            {data.tiers.map((t) => (
              <li key={`${t.category_slug}/${t.service_slug}/${t.tier}`}>{t.category_slug} / {t.service_slug} ({t.tier} areas): {formatNairaFromKobo(t.min_minor)} to {formatNairaFromKobo(t.max_minor)}</li>
            ))}
            {data.areas.map((a) => (
              <li key={a.area_slug}>Area {a.area_slug} is in tier {a.tier}</li>
            ))}
          </ul>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="Category (slug)" value={form.category} onChange={set('category')} disabled={locked} />
            <Input label="Service (slug)" value={form.service} onChange={set('service')} disabled={locked} />
            <Input label="Lowest fee (₦)" inputMode="numeric" value={form.min} onChange={set('min')} disabled={locked} />
            <Input label="Highest fee (₦)" inputMode="numeric" value={form.max} onChange={set('max')} disabled={locked} />
            <Input label="Area tier (leave empty for all areas)" value={form.tier} onChange={set('tier')} disabled={locked} />
            <Input label="Reason for change" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} disabled={locked} />
          </div>
          <Button type="button" className="min-h-11" disabled={locked || busy} onClick={saveLimit}>Save limit</Button>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="Area (slug, for example lagos:lekki)" value={form.area} onChange={set('area')} disabled={locked} />
            <Input label="Put it in tier (empty removes it)" value={form.areaTier} onChange={set('areaTier')} disabled={locked} />
          </div>
          <Button type="button" variant="secondary" className="min-h-11" disabled={locked || busy || !form.area} onClick={() => void run('admin_set_fee_tier', { p_area_slug: form.area, p_tier: form.areaTier })}>
            Save area tier
          </Button>

          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="text-sm font-extrabold text-foreground">Services that end with the visit</h3>
            <p className="text-xs text-muted-foreground">
              The inspection fee is the whole charge (property viewing, for example). AskAlert&apos;s share set here replaces the general
              inspection share for this service only. Empty uses the general share. Only a super admin can save.
            </p>
            <ul className="space-y-1 text-xs">
              {data.services.filter((s) => s.visit_only).map((s) => (
                <li key={`${s.category_slug}/${s.service_slug}`}>
                  {s.category_slug} / {s.service_slug}: share {s.share_pct == null ? 'general' : `${s.share_pct}%`}
                  {s.share_min_minor == null ? '' : `, at least ${formatNairaFromKobo(s.share_min_minor)}`}
                  {s.min_tier ? `, vendors need the ${s.min_tier} level` : ''}
                </li>
              ))}
            </ul>
            <label className="block text-xs font-semibold">
              Service
              <select value={rule.key} onChange={(e) => pickService(e.target.value)} disabled={locked} className="mt-1 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="">Pick a service</option>
                {data.services.map((s) => (
                  <option key={`${s.category_slug}/${s.service_slug}`} value={`${s.category_slug}/${s.service_slug}`}>
                    {s.category_slug} / {s.service_slug}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={rule.visitOnly} onChange={(e) => setRule((r) => ({ ...r, visitOnly: e.target.checked }))} disabled={locked} />
              The booking ends with the visit (no job price)
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input label="AskAlert share (%)" inputMode="decimal" value={rule.share} onChange={(e) => setRule((r) => ({ ...r, share: e.target.value }))} disabled={locked} />
              <Input label="Smallest AskAlert share (₦)" inputMode="numeric" value={rule.smallest} onChange={(e) => setRule((r) => ({ ...r, smallest: e.target.value }))} disabled={locked} />
              <label className="block text-xs font-semibold">
                Level a vendor needs
                <select value={rule.tier} onChange={(e) => setRule((r) => ({ ...r, tier: e.target.value }))} disabled={locked} className="mt-1 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm">
                  <option value="">No extra level</option>
                  <option value="id">ID verified</option>
                  <option value="business">Business verified</option>
                  <option value="trusted">Trusted</option>
                </select>
              </label>
            </div>
            <Button type="button" className="min-h-11" disabled={locked || busy || !rule.key} onClick={saveRule}>Save service rules</Button>
          </div>
        </>
      )}
      {notice ? <p className="text-xs text-muted-foreground" role="status">{notice}</p> : null}
    </section>
  );
}
