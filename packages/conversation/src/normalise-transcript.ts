import { z } from 'zod';

export type TranscriptCatalogContext = {
  categories: readonly string[];
  types: readonly string[];
  services: readonly string[];
  locations: readonly string[];
};

export type NormalisedTranscript = {
  text: string;
  categorySlug: string | null;
  typeSlug: string | null;
  serviceSlug: string | null;
  locationSlug: string | null;
  quantity: number | null;
  startDate: string | null;
  confirm: true;
};

export type TranscriptModel = {
  completeJson: (input: { system: string; user: string }) => Promise<unknown>;
};

const modelSchema = z
  .object({
    text: z.string().max(4000).optional(),
    categorySlug: z.string().nullable().optional(),
    typeSlug: z.string().nullable().optional(),
    serviceSlug: z.string().nullable().optional(),
    locationSlug: z.string().nullable().optional(),
    quantity: z.number().int().positive().max(100000).nullable().optional(),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
  })
  .strict();

function allowed(value: string | null | undefined, list: readonly string[]): string | null {
  if (!value) return null;
  return list.includes(value) ? value : null;
}

/**
 * Fix a transcript after speech-to-text. Claude sees text only, never audio.
 * Ids must come from the catalog and geography lists. Unknown ids are dropped.
 */
export async function normaliseTranscript(
  text: string,
  catalogContext: TranscriptCatalogContext,
  client?: TranscriptModel | null,
): Promise<NormalisedTranscript> {
  const original = text.trim().slice(0, 4000);
  const empty: NormalisedTranscript = {
    text: original,
    categorySlug: null,
    typeSlug: null,
    serviceSlug: null,
    locationSlug: null,
    quantity: null,
    startDate: null,
    confirm: true,
  };
  if (!client || !original) return empty;

  const system = [
    'You clean up a speech-to-text transcript for an AskAlert buyer request.',
    'Return JSON only. Keys: text, categorySlug, typeSlug, serviceSlug, locationSlug, quantity, startDate.',
    'text is the corrected sentence. Fix mis-heard service and place names.',
    'Use ONLY ids from the lists. If you are not sure, use null. Never invent an id.',
    'quantity is a positive integer or null. startDate is YYYY-MM-DD or null.',
    `Categories: ${JSON.stringify(catalogContext.categories)}`,
    `Types: ${JSON.stringify(catalogContext.types)}`,
    `Services: ${JSON.stringify(catalogContext.services)}`,
    `Locations: ${JSON.stringify(catalogContext.locations)}`,
  ].join('\n');

  try {
    const raw = await client.completeJson({ system, user: original });
    const parsed = modelSchema.safeParse(raw);
    if (!parsed.success) return empty;
    return {
      text: (parsed.data.text ?? original).trim().slice(0, 4000) || original,
      categorySlug: allowed(parsed.data.categorySlug, catalogContext.categories),
      typeSlug: allowed(parsed.data.typeSlug, catalogContext.types),
      serviceSlug: allowed(parsed.data.serviceSlug, catalogContext.services),
      locationSlug: allowed(parsed.data.locationSlug, catalogContext.locations),
      quantity: parsed.data.quantity ?? null,
      startDate: parsed.data.startDate ?? null,
      confirm: true,
    };
  } catch {
    return empty;
  }
}
