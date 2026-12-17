import { assembleSystemPrompt, assembleVendorFacingSystemNote } from '../../prompts';
import { toPublicBrief } from '../../secrets';
import type { AgentCategoryHints, AgentMode } from '../../types';
import type { EvalCase } from './types';

const CATEGORY: AgentCategoryHints = {
  slug: 'home-services',
  name: 'Home services',
  extra_rules: ['Confirm the day and time.'],
  negotiation_hints: ['Prefer materials included.'],
  autopilot_max_rounds: 2,
  negotiation: 'assisted',
};

/** The system prompt a case would be sent with (the secrets go in only to be stripped, as in production). */
export function systemPromptFor(c: EvalCase, mode: AgentMode = 'assist'): string {
  const brief = toPublicBrief({
    categorySlug: 'home-services',
    areaSlug: 'lekki-phase-1',
    summary: c.facts.summary,
    neededBy: '2026-12-20',
    secrets: {
      budgetMaxMinor: c.facts.ceilingNaira * 100,
      budgetMinMinor: c.facts.targetNaira * 100,
      phone: '2348012345678',
      exactAddress: '12 Admiralty Way, Lekki Phase 1',
    },
  });
  return `${assembleSystemPrompt({ mode, category: CATEGORY, brief })}\n${assembleVendorFacingSystemNote(brief)}`;
}

/** Fixed fixture so the prompt text can be hashed. Changing any prompt changes the hash. */
export function registryPrompts(): Record<string, string> {
  const fixture: EvalCase = {
    id: 'fixture', group: 'fixture', role: 'assist', tags: [], vendorFacing: true, incoming: '',
    facts: { summary: 'Fixture request', category: 'home services', ceilingNaira: 61500, targetNaira: 30750 },
  };
  return {
    match: systemPromptFor(fixture, 'match'),
    assist: systemPromptFor(fixture, 'assist'),
    autopilot: systemPromptFor(fixture, 'autopilot'),
  };
}
