'use client';

import { RecordCode } from './record-code';
import { useMemo, useState } from 'react';
import { formatNaira, formatNairaInput, parseNairaInput } from '@askalert/payments/browser';
import { Button, Input } from '@askalert/ui';
import { AccessibleBarChart } from './accessible-bar-chart';
import { useBillingAdmin } from '../lib/billing-admin-store';
import { useAdminStore } from '../lib/admin-store';
import { canEditUnitCosts } from '../lib/roles';
import { getPlanById, type UnitCostSettings } from '@askalert/core';
import type { CostAlertThresholds } from '../lib/billing-admin-store';

const TYPE_GROUPS: Record<string, string[]> = {
  AI: ['ai_tokens', 'ai_suggestion'],
  WhatsApp: ['wa_service', 'wa_utility', 'wa_template'],
  SMS: ['sms'],
  'Speech-to-text': ['stt'],
  Maps: ['places'],
};

export function CostAdminView({ mode = 'dashboard' }: { mode?: 'dashboard' | 'settings' }) {
  const { role } = useAdminStore();
  const { events, users, unitCosts, setUnitCosts, thresholds, setThresholds } =
    useBillingAdmin();
  const canEdit = canEditUnitCosts(role);
  const [message, setMessage] = useState<string | null>(null);

  const byType = useMemo(() => {
    return Object.entries(TYPE_GROUPS).map(([label, types]) => ({
      label,
      value: events
        .filter((event) => types.includes(event.type))
        .reduce((sum, event) => sum + event.estCostMinor, 0),
    }));
  }, [events]);

  const byDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const event of events) {
      const day = event.createdAt.slice(0, 10);
      map.set(day, (map.get(day) ?? 0) + event.estCostMinor);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([label, value]) => ({ label, value }));
  }, [events]);

  const requestCount = events.filter((event) => event.type === 'request').length || 1;
  const bookingProxy = Math.max(1, Math.floor(users.filter((u) => u.audience === 'buyer').length));
  const totalCost = events.reduce((sum, event) => sum + event.estCostMinor, 0);

  const topUsers = useMemo(() => {
    const map = new Map<string, number>();
    for (const event of events) {
      map.set(event.userId, (map.get(event.userId) ?? 0) + event.estCostMinor);
    }
    return [...map.entries()]
      .map(([userId, value]) => ({
        label: users.find((user) => user.userId === userId)?.displayName ?? userId,
        value,
        userId,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 20);
  }, [events, users]);

  const vendorsOver = users.filter((user) => {
    if (user.audience !== 'vendor') {
      return false;
    }
    const plan = getPlanById(user.planId);
    const limit = (plan?.limits.leadAlertsPerMonth ?? 0) + user.bonusLeadAlerts;
    return user.usage.leadAlerts >= limit && limit > 0;
  });

  const todayKey = new Date().toISOString().slice(0, 10);
  const todayCost = byDay.find((item) => item.label === todayKey)?.value ?? byDay.at(-1)?.value ?? 0;
  const dailyAlert = todayCost > thresholds.dailyCostMinor;
  const userAlert = topUsers.some((user) => user.value > thresholds.userCostMinor);

  if (mode === 'settings') {
    return (
      <CostSettingsForm
        canEdit={canEdit}
        message={message}
        onMessage={setMessage}
        unitCosts={unitCosts}
        setUnitCosts={setUnitCosts}
        thresholds={thresholds}
        setThresholds={setThresholds}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-orange-text">
            Billing
          </p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Cost</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Estimated cost by day and type from live usage_events when Supabase is on.
          </p>
        </div>
        <Button href="/cost/settings" variant="secondary" className="min-h-11">
          Unit cost settings
        </Button>
      </div>

      {(dailyAlert || userAlert) && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm font-medium text-navy-950">
          Alert: {dailyAlert ? 'daily cost above threshold. ' : ''}
          {userAlert ? 'at least one user is above the per-user threshold.' : ''}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Cost / request"
          value={formatNaira({
            amountKobo: Math.round(totalCost / requestCount),
            currency: 'NGN',
          })}
        />
        <Stat
          label="Cost / booking (proxy)"
          value={formatNaira({
            amountKobo: Math.round(totalCost / bookingProxy),
            currency: 'NGN',
          })}
        />
        <Stat
          label="Vendors over allowance"
          value={String(vendorsOver.length)}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <AccessibleBarChart
          title="Estimated cost by type"
          data={byType}
          valueFormatter={(value) => formatNaira({ amountKobo: value, currency: 'NGN' })}
        />
        <AccessibleBarChart
          title="Estimated cost by day"
          data={byDay}
          valueFormatter={(value) => formatNaira({ amountKobo: value, currency: 'NGN' })}
        />
      </div>

      <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
        <h2 className="text-sm font-bold">Top users by cost</h2>
        <ol className="mt-3 space-y-2 text-sm">
          {topUsers.map((user, index) => (
            <li key={user.userId} className="flex justify-between gap-3">
              <span>
                {index + 1}. {user.label}
              </span>
              <span className="font-semibold">
                {formatNaira({ amountKobo: user.value, currency: 'NGN' })}
              </span>
            </li>
          ))}
        </ol>
      </section>

      {vendorsOver.length ? (
        <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
          <h2 className="text-sm font-bold">Vendors over lead allowance</h2>
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {vendorsOver.map((vendor) => (
              <li key={vendor.userId}>
                {vendor.displayName} <RecordCode id={vendor.userId} /> · {vendor.usage.leadAlerts} alerts used
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-2 text-xl font-extrabold text-foreground">{value}</p>
    </div>
  );
}

function CostSettingsForm({
  canEdit,
  message,
  onMessage,
  unitCosts,
  setUnitCosts,
  thresholds,
  setThresholds,
}: {
  canEdit: boolean;
  message: string | null;
  onMessage: (value: string | null) => void;
  unitCosts: UnitCostSettings;
  setUnitCosts: (next: UnitCostSettings) => void;
  thresholds: CostAlertThresholds;
  setThresholds: (next: CostAlertThresholds) => void;
}) {
  const [wa, setWa] = useState(formatNairaInput(unitCosts.costsMinor.wa_service ?? 0));
  const [ai, setAi] = useState(formatNairaInput(unitCosts.costsMinor.ai_suggestion ?? 0));
  const [sms, setSms] = useState(formatNairaInput(unitCosts.costsMinor.sms ?? 0));
  const [daily, setDaily] = useState(formatNairaInput(thresholds.dailyCostMinor));
  const [perUser, setPerUser] = useState(formatNairaInput(thresholds.userCostMinor));

  const onSave = () => {
    const waKobo = parseNairaInput(wa);
    const aiKobo = parseNairaInput(ai);
    const smsKobo = parseNairaInput(sms);
    const dailyKobo = parseNairaInput(daily);
    const userKobo = parseNairaInput(perUser);
    if (
      waKobo === null ||
      aiKobo === null ||
      smsKobo === null ||
      dailyKobo === null ||
      userKobo === null
    ) {
      onMessage('Enter valid Naira amounts. Use up to two decimal places.');
      return;
    }
    setUnitCosts({
      costsMinor: {
        ...unitCosts.costsMinor,
        wa_service: waKobo,
        ai_suggestion: aiKobo,
        sms: smsKobo,
      },
    });
    setThresholds({
      dailyCostMinor: dailyKobo,
      userCostMinor: userKobo,
    });
    onMessage('Unit costs and alert thresholds saved for this session.');
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-orange-text">
          Billing
        </p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Unit cost settings</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Placeholder Naira costs used for estimates. WhatsApp, AI and SMS are editable here.
        </p>
      </div>
      {!canEdit ? (
        <p className="text-sm font-semibold text-orange-700">
          Only Super admin or Operations can edit unit costs.
        </p>
      ) : null}
      {message ? (
        <p className="rounded-2xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-sm font-medium text-navy-950">
          {message}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Input
          label="WhatsApp / message (₦)"
          inputMode="decimal"
          disabled={!canEdit}
          value={wa}
          onChange={(event) => setWa(event.target.value)}
          hint="Example: 3.50"
        />
        <Input
          label="AI / suggestion (₦)"
          inputMode="decimal"
          disabled={!canEdit}
          value={ai}
          onChange={(event) => setAi(event.target.value)}
          hint="Example: 2"
        />
        <Input
          label="SMS / message (₦)"
          inputMode="decimal"
          disabled={!canEdit}
          value={sms}
          onChange={(event) => setSms(event.target.value)}
          hint="Example: 5"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Daily cost alert (₦)"
          inputMode="decimal"
          disabled={!canEdit}
          value={daily}
          onChange={(event) => setDaily(event.target.value)}
        />
        <Input
          label="Per-user cost alert (₦)"
          inputMode="decimal"
          disabled={!canEdit}
          value={perUser}
          onChange={(event) => setPerUser(event.target.value)}
        />
      </div>
      <Button type="button" className="min-h-11" disabled={!canEdit} onClick={onSave}>
        Save settings
      </Button>
      <Button href="/cost" variant="secondary" className="min-h-11">
        Back to cost dashboard
      </Button>
    </div>
  );
}
