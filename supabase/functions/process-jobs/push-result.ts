/**
 * Kept so the buyer drain's import does not change. The shared gate (supabase/functions/_shared/push-gate.ts) owns this code now.
 */
export { classifyPushResponse, type PushOutcome } from '../_shared/push-gate.ts';
