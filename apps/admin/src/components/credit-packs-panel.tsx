'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';
import { creditPacksSchema, type AdminCreditPack } from '../lib/phase14';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, Panel } from './admin-ui';
import { Gate } from './gate';

function PackRow({ pack, reason, onSaved }: { pack: AdminCreditPack; reason: string; onSaved: (message: string) => void }) {
  const [naira, setNaira] = useState(String(pack.price_minor / 100));
  const [bonus, setBonus] = useState(String(pack.bonus_minor / 100));
  const [label, setLabel] = useState(pack.label);

  async function save(change: { enabled?: boolean; popular?: boolean }) {
    const client = adminBrowserClient();
    if (!client) return onSaved('Sign in required.');
    const res = await adminRpc(client, 'admin_save_credit_pack', {
      p_id: pack.id,
      p_mode: pack.mode,
      p_price_minor: Math.round(Number(naira) * 100),
      p_bonus_minor: Math.round(Number(bonus) * 100),
      p_label: label.trim(),
      p_sort_order: pack.sort_order,
      p_enabled: change.enabled ?? pack.enabled,
      p_popular: change.popular ?? pack.popular,
      p_reason: reason.trim(),
    });
    onSaved(res.error ? 'That pack was not saved. Check the amounts and the reason.' : 'Saved.');
  }

  const ready = reason.trim().length >= 5;
  return (
    <li className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-bold">
        {formatNairaFromKobo(pack.price_minor)} · {pack.enabled ? 'offered' : 'not offered'}{pack.popular ? ' · most popular' : ''} · version {pack.version}
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Input label="Price (₦)" type="number" min={100} value={naira} onChange={(event) => setNaira(event.target.value)} />
        <Input label="Bonus (₦)" type="number" min={0} value={bonus} onChange={(event) => setBonus(event.target.value)} />
        <Input label="Name on the receipt" value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Gate rpc="admin_save_credit_pack"><Button type="button" className="min-h-11" disabled={!ready} onClick={() => void save({})}>Save</Button></Gate>
        <Gate rpc="admin_save_credit_pack"><Button type="button" variant="secondary" className="min-h-11" disabled={!ready} onClick={() => void save({ enabled: !pack.enabled })}>{pack.enabled ? 'Stop offering' : 'Offer'}</Button></Gate>
        <Gate rpc="admin_save_credit_pack"><Button type="button" variant="ghost" className="min-h-11" disabled={!ready} onClick={() => void save({ popular: !pack.popular })}>{pack.popular ? 'Remove "most popular"' : 'Mark most popular'}</Button></Gate>
      </div>
    </li>
  );
}

export function CreditPacksPanel() {
  const [packs, setPacks] = useState<AdminCreditPack[] | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const res = await adminRpc(client, 'admin_list_credit_packs');
    const parsed = creditPacksSchema.safeParse(res.data);
    setPacks(parsed.success ? parsed.data : []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Panel id="credit-packs" title="Credit packs" description="Used only while the Credit packs feature is on. VAT is added at checkout. A credit is worth its naira value.">
      <div className="space-y-4">
        <Input label="Reason for a change" hint="At least 5 characters. Audited." value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {packs === null ? (
          <LoadingRows rows={3} label="Loading packs" />
        ) : (
          (['buyer', 'vendor'] as const).map((mode) => (
            <div key={mode}>
              <h3 className="mb-2 text-sm font-extrabold capitalize">{mode} packs</h3>
              <ul className="space-y-2">
                {packs.filter((p) => p.mode === mode).map((pack) => (
                  <PackRow key={`${pack.id}:${pack.version}`} pack={pack} reason={reason} onSaved={(m) => { setNotice(m); void load(); }} />
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </Panel>
  );
}
