'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { Notice, Panel, StatusBadge } from './admin-ui';
import {
  connectionText,
  fetchAiCost,
  fetchClaudeConfig,
  saveAgentCaps,
  saveAgentModel,
  saveAgentPrice,
  testClaudeConnection,
  usesTemperature,
  type AgentCaps,
  type AgentConfig,
  type AgentFx,
  type AgentModelRow,
  type AgentPriceRow,
  type AiCostRow,
} from '../lib/claude-config';

const INPUT =
  'min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground';
const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 });
const kobo = (n: number) => naira.format(n / 100);

export function ClaudeConfigPanel({ canEdit }: { canEdit: boolean }) {
  const [config, setConfig] = useState<AgentConfig | null>(null);
  const [cost, setCost] = useState<AiCostRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [caps, setCaps] = useState<AgentCaps | null>(null);
  const [fx, setFx] = useState<AgentFx | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, k] = await Promise.all([fetchClaudeConfig(), fetchAiCost(7)]);
      setConfig(c);
      setCaps(c.caps);
      setFx(c.fx);
      setCost(k);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await work();
      setMessage(done);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'That did not save.');
    } finally {
      setBusy(false);
    }
  };

  const unconfirmed = config?.prices.some((p) => !p.confirmed) || config?.fx.confirmed === false;

  return (
    <div className="space-y-5">
      {message ? <Notice tone="info">{message}</Notice> : null}
      {unconfirmed ? (
        <Notice tone="warning">
          Prices or the exchange rate are placeholders. Costs shown here are estimates until you confirm them.
        </Notice>
      ) : null}

      <Panel
        title="Connection"
        description="Checks the Anthropic key stored as a Supabase secret. The key is never shown."
        actions={
          <Button
            disabled={busy || !canEdit}
            onClick={() => {
              setBusy(true);
              void testClaudeConnection()
                .then((t) => setMessage(connectionText(t)))
                .finally(() => setBusy(false));
            }}
          >
            Test connection
          </Button>
        }
      />

      <Panel title="Models by role" description="No model names live in code. Change one here and the next call uses it.">
        <div className="space-y-3">
          {(config?.models ?? []).map((m) => (
            <ModelRow key={m.role} row={m} disabled={!canEdit || busy} onSave={(r) => void run(() => saveAgentModel(r), `Saved ${r.role}.`)} />
          ))}
        </div>
      </Panel>

      <Panel title="Prices" description="US dollars per million tokens. Mark confirmed once you have checked the provider's price list.">
        <div className="space-y-3">
          {(config?.prices ?? []).map((p) => (
            <PriceRow key={p.model} row={p} disabled={!canEdit || busy} onSave={(r) => void run(() => saveAgentPrice(r), `Saved ${r.model}.`)} />
          ))}
        </div>
      </Panel>

      {caps && fx ? (
        <Panel title="Spend caps" description="Amounts in naira. At the alert level admins are told; at 100 percent that scope falls back to rules.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Num label="Per user per month (₦)" value={caps.per_user_month_kobo / 100} onChange={(v) => setCaps({ ...caps, per_user_month_kobo: Math.round(v * 100) })} />
            <Num label="Per request (₦)" value={caps.per_mission_kobo / 100} onChange={(v) => setCaps({ ...caps, per_mission_kobo: Math.round(v * 100) })} />
            <Num label="Whole platform per day (₦)" value={caps.platform_day_kobo / 100} onChange={(v) => setCaps({ ...caps, platform_day_kobo: Math.round(v * 100) })} />
            <Num label="Alert at (percent)" value={caps.alert_pct} onChange={(v) => setCaps({ ...caps, alert_pct: Math.round(v) })} />
            <Num label="Naira per US dollar" value={fx.usd_ngn} onChange={(v) => setFx({ ...fx, usd_ngn: v })} />
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={fx.confirmed} onChange={(e) => setFx({ ...fx, confirmed: e.target.checked })} />
              Exchange rate confirmed
            </label>
          </div>
          <div className="mt-3">
            <Button disabled={!canEdit || busy} onClick={() => void run(() => saveAgentCaps(caps, fx), 'Caps saved.')}>
              Save caps
            </Button>
          </div>
        </Panel>
      ) : null}

      <Panel title="Cost, last 7 days" description="From the call record: counts and cost only, never message text.">
        {cost.length === 0 ? (
          <p className="text-sm text-muted-foreground">No calls yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr><th className="py-2 pr-3">Role</th><th className="pr-3">Model</th><th className="pr-3">Calls</th><th className="pr-3">Failed</th><th className="pr-3">Tokens in/out</th><th className="pr-3">Cost</th><th>Avg ms</th></tr>
              </thead>
              <tbody>
                {cost.map((r) => (
                  <tr key={`${r.role}-${r.model}`} className="border-t border-border">
                    <td className="py-2 pr-3 font-medium">{r.role}</td><td className="pr-3">{r.model}</td>
                    <td className="pr-3">{r.calls}</td><td className="pr-3">{r.failures}</td>
                    <td className="pr-3">{r.input_tokens} / {r.output_tokens}</td>
                    <td className="pr-3">{kobo(r.cost_kobo)}</td><td>{r.avg_latency_ms ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Num({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      <input className={INPUT} type="number" min={0} step="any" value={Number.isFinite(value) ? value : 0} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function ModelRow({ row, disabled, onSave }: { row: AgentModelRow; disabled: boolean; onSave: (r: AgentModelRow) => void }) {
  const [r, setR] = useState(row);
  useEffect(() => setR(row), [row]);
  return (
    <div className="grid gap-2 rounded-2xl border border-border p-3 sm:grid-cols-6">
      <div className="flex items-center gap-2 sm:col-span-1"><span className="text-sm font-semibold">{r.role}</span>{r.enabled ? null : <StatusBadge tone="warning">Off</StatusBadge>}</div>
      <input aria-label={`${r.role} model`} className={`${INPUT} sm:col-span-2`} value={r.model} onChange={(e) => setR({ ...r, model: e.target.value })} />
      <input aria-label={`${r.role} fallback model`} placeholder="Fallback" className={`${INPUT} sm:col-span-2`} value={r.fallback_model ?? ''} onChange={(e) => setR({ ...r, fallback_model: e.target.value })} />
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={r.enabled} onChange={(e) => setR({ ...r, enabled: e.target.checked })} />On</label>
      <input aria-label={`${r.role} max input tokens`} type="number" className={INPUT} value={r.max_input_tokens} onChange={(e) => setR({ ...r, max_input_tokens: Number(e.target.value) })} />
      <input aria-label={`${r.role} max output tokens`} type="number" className={INPUT} value={r.max_output_tokens} onChange={(e) => setR({ ...r, max_output_tokens: Number(e.target.value) })} />
      {usesTemperature(r.model) ? (
        <input aria-label={`${r.role} temperature`} type="number" step="0.1" min={0} max={1} className={INPUT} value={r.temperature} onChange={(e) => setR({ ...r, temperature: Number(e.target.value) })} />
      ) : (
        <p className="flex min-h-11 items-center text-xs text-muted-foreground" data-testid={`${r.role}-temperature-note`}>Temperature is not used for this model. It is never sent.</p>
      )}
      <div className="sm:col-span-3"><Button disabled={disabled} onClick={() => onSave(r)}>Save</Button></div>
    </div>
  );
}

function PriceRow({ row, disabled, onSave }: { row: AgentPriceRow; disabled: boolean; onSave: (r: AgentPriceRow) => void }) {
  const [r, setR] = useState(row);
  useEffect(() => setR(row), [row]);
  return (
    <div className="grid gap-2 rounded-2xl border border-border p-3 sm:grid-cols-6">
      <span className="flex items-center text-sm font-semibold sm:col-span-2">{r.model}</span>
      <Num label="Input" value={r.input_usd_per_mtok} onChange={(v) => setR({ ...r, input_usd_per_mtok: v })} />
      <Num label="Output" value={r.output_usd_per_mtok} onChange={(v) => setR({ ...r, output_usd_per_mtok: v })} />
      <Num label="Cached input" value={r.cached_input_usd_per_mtok} onChange={(v) => setR({ ...r, cached_input_usd_per_mtok: v })} />
      <div className="flex items-end gap-3">
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={r.confirmed} onChange={(e) => setR({ ...r, confirmed: e.target.checked })} />Confirmed</label>
        <Button disabled={disabled} onClick={() => onSave(r)}>Save</Button>
      </div>
    </div>
  );
}
