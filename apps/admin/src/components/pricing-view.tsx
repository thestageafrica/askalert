'use client';

import { countOf } from '@askalert/core';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { GROUP_NAMES, PRICE_NAMES, groupsSchema, historyName, historyValue, isCount, pricingSchema, showPrice, typedValue, type PriceField, type PriceGroups, type Pricing } from '../lib/pricing';
import { catalogSchema, planProblem, planVersionsSchema, type PlanCatalog, type PlanVersion } from '../lib/plan-catalog';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, PageHeader, Panel } from './admin-ui';
import { SectionTabs } from './section-tabs';
import { CreditPacksPanel } from './credit-packs-panel';
import { Gate } from './gate';
import { PlanCatalogEditor } from './plan-catalog-editor';
import { PlanVersionsPanel } from './plan-versions-panel';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

function Field({ field, reason, editable, onSave }: { field: PriceField; reason: string; editable: boolean; onSave: (key: string, value: number) => void }) {
  const [text, setText] = useState(String(isCount(field.key) ? field.value : field.value / 100));
  const value = typedValue(field.key, text);
  const inBounds = value !== null && value >= field.min && value <= field.max;
  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">{PRICE_NAMES[field.key] ?? field.key}: {showPrice(field.key, field.value)}</p>
      <p className="text-xs text-muted-foreground">
        {isCount(field.key) ? countOf(field.value, 'request') : `${field.value} kobo`}
        {field.changed_at ? `. Last changed by ${field.changed_by ?? 'staff'} on ${when(field.changed_at)}` : '. Not changed yet'}
      </p>
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          <Input label={isCount(field.key) ? 'New number' : 'New price in naira'} inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)}
            hint={`Between ${showPrice(field.key, field.min)} and ${showPrice(field.key, field.max)}.`} />
          <Gate rpc="admin_save_price">
            <Button type="button" variant="secondary" className="min-h-11" disabled={!inBounds || value === field.value || reason.trim().length < 10}
              onClick={() => value !== null && onSave(field.key, value)}>Save</Button>
          </Gate>
        </div>
      ) : null}
    </div>
  );
}

export function PricingView() {
  const { role } = useAdminStore();
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [catalog, setCatalog] = useState<PlanCatalog | null>(null);
  const [versions, setVersions] = useState<PlanVersion[]>([]);
  const [groups, setGroups] = useState<PriceGroups>([]);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const editable = can(role, 'admin_save_price');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const [p, g, c, v] = await Promise.all([adminRpc(client, 'admin_get_pricing'), adminRpc(client, 'admin_list_price_groups'), adminRpc(client, 'admin_get_plan_catalog'), adminRpc(client, 'admin_plan_versions')]);
    const parsed = pricingSchema.safeParse(p.data);
    if (p.error || !parsed.success) return setNotice('Could not read the prices.');
    setPricing(parsed.data);
    const plans = catalogSchema.safeParse(c.data);
    if (plans.success) setCatalog(plans.data);
    else setNotice('Could not read the plans.');
    const old = planVersionsSchema.safeParse(v.data);
    if (old.success) setVersions(old.data);
    const list = groupsSchema.safeParse(g.data);
    if (list.success) setGroups(list.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function change(fn: string, args: Record<string, unknown>) {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, fn, { ...args, p_reason: reason.trim() });
    setNotice(res.error ? planProblem(res.error.message) : 'Saved. New purchases and charges use it from now.');
    if (!res.error) {
      setReason('');
      await load();
    }
  }

  const of = (key: string) => pricing?.fields.find((f) => f.key === key);
  const section = (keys: string[]) => keys.map((key) => {
    const field = of(key);
    return field ? <Field key={`${key}:${field.value}`} field={field} reason={reason} editable={editable}
      onSave={(k, value) => void change('admin_save_price', { p_key: k, p_value: value })} /> : null;
  });
  const money = (key: string) => showPrice(key, of(key)?.value ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Money" title="Pricing and plans" description="A change applies to new purchases and charges only. Past charges, balances and plans people already have stay as they are." />
      {notice ? <Notice tone={notice.startsWith('Saved') ? 'success' : 'warning'}>{notice}</Notice> : null}
      {editable ? <Input label="Reason for the change" hint="At least 10 characters. Write it, then press Save." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /> : <Notice tone="warning">Only a super admin can change prices.</Notice>}
      {pricing === null ? <LoadingRows rows={4} label="Loading prices" /> : (
        <SectionTabs label="Pricing sections" sections={[
          { id: 'plans', label: 'Plans', content: <>{catalog ? <PlanCatalogEditor catalog={catalog} editable={editable} ready={reason.trim().length >= 10} change={(fn, args) => void change(fn, args)} /> : null}{versions.length > 0 ? <PlanVersionsPanel versions={versions} editable={editable} ready={reason.trim().length >= 10} change={(fn, args) => void change(fn, args)} /> : null}</> },
          { id: 'prices', label: 'Requests and leads', content: <>
          <Panel title="Extra buyer request">
            <div className="space-y-2">
              {section(['buyer_extra_request'])}
              <p className="text-sm text-muted-foreground">What a buyer sees: {of('buyer_free_requests')?.value} requests a month free, then {money('buyer_extra_request')} each from their credit.</p>
            </div>
          </Panel>
          <Panel title="Vendor leads" description="Charged once, when a vendor first sends a quote on a lead, only while the Lead pricing switch is on. The buyer's budget is never used.">
            <div className="space-y-2">
              {section(['lead_everyday', 'lead_home_trades', 'lead_larger_jobs'])}
              <p className="text-sm text-muted-foreground">What a vendor sees: “Sending a quote on this lead costs {money('lead_home_trades')} from your credit.”</p>
              <ul className="space-y-2">
                {groups.map((g) => (
                  <li key={g.slug} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
                    <span>{g.name}<span className="block text-xs text-muted-foreground">{g.changed_at ? `Changed by ${g.changed_by ?? 'staff'} on ${when(g.changed_at)}` : 'Not changed yet'}</span></span>
                    <select aria-label={`Price group for ${g.name}`} className="min-h-11 rounded-xl border border-border bg-card px-3" value={g.group}
                      disabled={!can(role, 'admin_save_category_group') || reason.trim().length < 10}
                      onChange={(e) => void change('admin_save_category_group', { p_slug: g.slug, p_group: e.target.value })}>
                      {Object.entries(GROUP_NAMES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
          <Panel title="Welcome credit" description="Given once when a vendor is first approved. 0 turns it off.">
            <div className="space-y-2">
              {section(['welcome_credit'])}
              <p className="text-sm text-muted-foreground">What a vendor sees in their history: Welcome credit, {money('welcome_credit')}.</p>
            </div>
          </Panel>
          </> },
          ...(can(role, 'admin_save_credit_pack') ? [{ id: 'packs', label: 'Credit packs', content: <CreditPacksPanel /> }] : []),
          { id: 'history', label: 'Change history', content: (
          <Panel title="Change history">
            {pricing.history.length === 0 ? <p className="text-sm text-muted-foreground">No change yet.</p> : (
              <ul className="space-y-2">
                {pricing.history.map((h) => (
                  <li key={h.id} className="rounded-xl border border-border p-3 text-sm">
                    <span className="font-semibold">{historyName(h.key)}</span>: {h.old === null ? '' : `${historyValue(h.key, h.old)} to `}{historyValue(h.key, h.new)}
                    <span className="block text-xs text-muted-foreground">{h.by ?? 'staff'}, {when(h.at)}: {h.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          ) },
        ]} />
      )}
    </div>
  );
}
