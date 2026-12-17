/**
 * Claude for messy WhatsApp free text (Prompt 53), now on the one shared client (Prompt 139):
 * model from the agent_models table, timeout and retries, spend caps and kill switches through the
 * gate, a call record, and contact details masked before anything leaves. Any refusal or failure
 * returns null, and the caller keeps the rules-based parse.
 */
import { maskForClaude } from '../_shared/claude/index.ts';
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
      const result = await runner.run<Record<string, unknown> | null>({
        role: 'intake_interpreter',
        system: { stable: input.system },
        messages: [{ role: 'user', content: masked.text }],
        schema: { type: 'object' },
        allowedNaira: null,
        fallback: () => null,
      });
      return result.source === 'claude' ? result.value : null;
    },
  };
}
