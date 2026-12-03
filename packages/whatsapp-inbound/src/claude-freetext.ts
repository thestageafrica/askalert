import {
  constrainedOptionsForPrompt,
  parseFreeTextRequest,
  type CaptureDraft,
  type FreeTextParseResult,
} from '@askalert/conversation';

export type ClaudeFreeTextClient = {
  completeJson: (input: {
    system: string;
    user: string;
  }) => Promise<Partial<CaptureDraft> | null>;
};

/**
 * Prefer heuristic parse; optionally enrich with Claude when a client is provided.
 * Claude must only pick ids from the constrained option lists.
 */
export async function parseFreeTextWithOptionalClaude(
  text: string,
  client?: ClaudeFreeTextClient | null,
): Promise<FreeTextParseResult> {
  const heuristic = parseFreeTextRequest(text);
  if (!client || heuristic.confidence === 'high') {
    return heuristic;
  }

  const options = constrainedOptionsForPrompt();
  const system = [
    'You extract AskAlert marketplace request fields from messy buyer text.',
    'Return JSON only with keys from: categorySlug, typeSlug, items[{serviceSlug,quantity}], startDate, stateSlug, locationSlug, budgetMaxMinor, involvement.',
    'Use ONLY ids from the provided option lists. Never invent slugs.',
    'budgetMaxMinor is integer kobo (naira * 100). involvement is match|relay|assist|autopilot.',
    `Categories: ${JSON.stringify(options.categories.slice(0, 40))}`,
    `Types: ${JSON.stringify(options.types.slice(0, 80))}`,
    `Services: ${JSON.stringify(options.services.slice(0, 120))}`,
    `Locations: ${JSON.stringify(options.locations.slice(0, 80))}`,
  ].join('\n');

  try {
    const patch = await client.completeJson({ system, user: text });
    if (!patch) {
      return heuristic;
    }
    return {
      draftPatch: { ...heuristic.draftPatch, ...patch },
      gaps: heuristic.gaps,
      confidence: 'medium',
      notes: [...heuristic.notes, 'claude_enriched'],
    };
  } catch {
    return heuristic;
  }
}
