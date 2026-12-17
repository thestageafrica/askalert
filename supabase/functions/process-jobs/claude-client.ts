/**
 * Claude for messy WhatsApp free text (Prompt 53), now on the one shared client (Prompt 139):
 * model from the agent_models table, timeout and retries, spend caps and kill switches through the
 * gate, a call record, and contact details masked before anything leaves. Any refusal or failure
 * returns null, and the caller keeps the rules-based parse.
 */
import { INTAKE_SCHEMA, maskForClaude, prepareIntakeRequest, readAllowedOptions, sanitiseIntake } from '../_shared/claude/index.ts';
import { createEdgeRunner } from '../_shared/claude/supabase-db.ts';

export type ClaudeFreeTextClient = {
  completeJson: (input: {
    system: string;
    user: string;
  }) => Promise<Record<string, unknown> | null>;
};

type Rpc = Parameters<typeof createEdgeRunner>[0];

export function createClaudeFreeTextClient(admin: Rpc): ClaudeFreeTextClient {
  const runner = createEdgeRunner(admin);
  return {
    async completeJson(input) {
      const masked = maskForClaude(input.user);
      const prepared = prepareIntakeRequest(input.system, masked.text);
      const result = await runner.run<unknown>({
        role: 'intake_interpreter',
        system: { stable: prepared.system },
        messages: [{ role: 'user', content: prepared.user }],
        schema: INTAKE_SCHEMA, // the API holds the shape; the runner re-checks it, the length limits, contact details, links and figures
        allowedNaira: prepared.allowedNaira, // only figures the buyer wrote
        fallback: () => null,
      });
      // Last gate before code uses it: field by field, budget only if the buyer wrote that figure, never autopilot, ids only from the lists the model was offered.
      return result.source === 'claude' ? (sanitiseIntake(result.value, masked.text, readAllowedOptions(input.system)) as Record<string, unknown> | null) : null;
    },
  };
}
