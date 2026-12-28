/** Plans as saved in the database. The price shown is the one checkout charges. */
import { z } from 'zod';
import { listPlans, planDefinitionSchema } from '@askalert/core';
import type { AskAlertSupabase } from '@askalert/db';
import { adminRpc } from './admin-rpc';
import type { AdminPlanRecord, PlanDraftInput } from './plan-admin';

const PRICE_KEYS: Record<string, string> = { plan_buyer_starter: 'buyer_starter_price_minor', plan_vendor_pro: 'vendor_pro_price_minor' };
const CHECKOUT_DEFAULTS: Record<string, number> = { plan_buyer_starter: 300_000, plan_vendor_pro: 500_000 };

const versionSchema = z.object({
  plan_id: z.string(),
  version: z.number().int(),
  price_minor: z.number().int(),
  period_days: z.number().int(),
  limits: planDefinitionSchema.shape.limits,
  features: z.unknown(),
  change_note: z.string(),
  created_at: z.string(),
});
const settingSchema = z.array(z.object({ key: z.string(), value: z.coerce.number().int() }));

export function toPlanRecords(versions: unknown, settings: unknown): AdminPlanRecord[] | null {
  const rows = z.array(versionSchema).safeParse(versions);
  const prices = settingSchema.safeParse(settings);
  if (!rows.success || !prices.success) return null;
  return listPlans(true).flatMap((plan) => {
    const own = rows.data.filter((row) => row.plan_id === plan.id).sort((a, b) => a.version - b.version);
    const last = own[own.length - 1];
    if (!last) return [];
    const key = PRICE_KEYS[plan.id];
    const checkout = key ? (prices.data.find((s) => s.key === key)?.value ?? CHECKOUT_DEFAULTS[plan.id]) : undefined;
    return [{
      id: plan.id,
      slug: plan.slug,
      audience: plan.audience,
      name: plan.name,
      disabled: plan.disabled,
      currentVersion: last.version,
      versions: own.map((row) => {
        const features = planDefinitionSchema.shape.features.safeParse(row.features);
        return {
          version: row.version,
          priceMinor: row.version === last.version ? (checkout ?? row.price_minor) : row.price_minor,
          periodDays: row.period_days,
          limits: row.limits,
          features: features.success ? features.data : plan.features,
          changeNote: row.change_note,
          createdAt: row.created_at,
        };
      }),
    }];
  });
}

export async function fetchPlans(client: AskAlertSupabase): Promise<AdminPlanRecord[] | null> {
  const [versions, settings] = await Promise.all([
    client.from('plan_versions').select('plan_id, version, price_minor, period_days, limits, features, change_note, created_at'),
    client.from('app_settings').select('key, value').in('key', Object.values(PRICE_KEYS)),
  ]);
  if (versions.error || settings.error) return null;
  return toPlanRecords(versions.data, settings.data);
}

/** Only the limits the Plans page edits; the database keeps the rest. */
export function editableLimits(audience: AdminPlanRecord['audience'], limits: PlanDraftInput['limits']) {
  const keys = audience === 'buyer' ? (['requestsPerMonth'] as const) : (['maxServiceAreas', 'maxStates', 'allowStatewide', 'leadAlertsPerMonth'] as const);
  return Object.fromEntries(keys.flatMap((key) => (limits[key] === undefined || limits[key] === null ? [] : [[key, limits[key]]])));
}

const PUBLISH_ERRORS: [string, string][] = [
  ['permission_denied', 'Only a Super admin can change plans.'],
  ['reason_required', 'Write a change note of at least 10 characters.'],
  ['version_conflict', 'This plan changed since you opened it. Reload the page and try again.'],
  ['out_of_bounds', 'A figure is outside its limits. A free plan has no price; a paid one is ₦100 to ₦1,000,000.'],
];

export async function publishPlanRemote(client: AskAlertSupabase, planId: string, baseVersion: number, draft: PlanDraftInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await adminRpc(client, 'admin_publish_plan', {
    p_plan_id: planId,
    p_base_version: baseVersion,
    p_price_minor: draft.priceMinor,
    p_limits: editableLimits(draft.audience, draft.limits),
    p_reason: draft.changeNote,
  });
  if (!res.error) return { ok: true };
  const message = res.error.message;
  return { ok: false, error: PUBLISH_ERRORS.find(([code]) => message.includes(code))?.[1] ?? 'The plan was not saved.' };
}
