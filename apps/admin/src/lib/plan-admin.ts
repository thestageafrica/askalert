import type { PlanDefinition, PlanLimits } from '@askalert/core';

export type AdminPlanVersion = {
  version: number;
  priceMinor: number;
  periodDays: number;
  limits: PlanLimits;
  features: PlanDefinition['features'];
  changeNote: string;
  createdAt: string;
};

export type AdminPlanRecord = {
  id: string;
  slug: string;
  audience: PlanDefinition['audience'];
  name: string;
  disabled: boolean;
  /** Live catalogue pointer — publishing bumps this without touching subscriptions. */
  currentVersion: number;
  versions: AdminPlanVersion[];
};

export function planFromCatalogue(plan: PlanDefinition): AdminPlanRecord {
  return {
    id: plan.id,
    slug: plan.slug,
    audience: plan.audience,
    name: plan.name,
    disabled: plan.disabled,
    currentVersion: 1,
    versions: [
      {
        version: 1,
        priceMinor: plan.priceMinor,
        periodDays: plan.periodDays,
        limits: plan.limits,
        features: plan.features,
        changeNote: 'Initial catalogue seed',
        createdAt: new Date().toISOString(),
      },
    ],
  };
}

export function getLiveVersion(plan: AdminPlanRecord): AdminPlanVersion {
  const live = plan.versions.find((item) => item.version === plan.currentVersion);
  if (!live) {
    throw new Error(`Missing live version ${plan.currentVersion} for ${plan.id}`);
  }
  return live;
}
