'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';

const listSchema = z.object({
  services: z.array(z.object({ category_slug: z.string(), service_slug: z.string(), min_minor: z.number().int(), max_minor: z.number().int() })),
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
  const [form, setForm] = useState({ category: '', service: '', tier: '', min: '', max: '', area: '', areaTier: '' });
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
    setNotice('Saved. It applies to new quotes.');
    await load();
  }

  function saveLimit() {
    const min = toMinor(form.min);
    const max = toMinor(form.max);
    if (!form.category || !form.service || min === null || max === null || max < min) {
      setNotice('Enter the category, service, and a lowest fee that is not above the highest.');
      return;
    }
    void run('admin_set_fee_limit', { p_category_slug: form.category, p_service_slug: form.service, p_tier: form.tier, p_min_minor: min, p_max_minor: max });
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
          </div>
          <Button type="button" className="min-h-11" disabled={locked || busy} onClick={saveLimit}>Save limit</Button>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="Area (slug, for example lagos:lekki)" value={form.area} onChange={set('area')} disabled={locked} />
            <Input label="Put it in tier (empty removes it)" value={form.areaTier} onChange={set('areaTier')} disabled={locked} />
          </div>
          <Button type="button" variant="secondary" className="min-h-11" disabled={locked || busy || !form.area} onClick={() => void run('admin_set_fee_tier', { p_area_slug: form.area, p_tier: form.areaTier })}>
            Save area tier
          </Button>
        </>
      )}
      {notice ? <p className="text-xs text-muted-foreground" role="status">{notice}</p> : null}
    </section>
  );
}
