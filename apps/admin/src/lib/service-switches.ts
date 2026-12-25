import { z } from 'zod';

export const serviceSwitchesSchema = z.array(
  z.object({
    category_slug: z.string(),
    service_slug: z.string(),
    enabled: z.boolean(),
    changed_by: z.string().nullable(),
    changed_at: z.string().nullable(),
    reason: z.string().nullable(),
  }),
);
export type ServiceSwitch = z.infer<typeof serviceSwitchesSchema>[number];

const LABELS: Record<string, string> = {
  'travel-tour/': 'Travel & Tour (the listing)',
  'auto-services/airport-transfer': 'Airport pickup and transfer (in Auto Services)',
};

export function switchLabel(row: Pick<ServiceSwitch, 'category_slug' | 'service_slug'>): string {
  const key = `${row.category_slug}/${row.service_slug}`;
  return LABELS[key] ?? key;
}

export function reasonOk(reason: string): boolean {
  const length = reason.trim().length;
  return length >= 5 && length <= 200;
}
