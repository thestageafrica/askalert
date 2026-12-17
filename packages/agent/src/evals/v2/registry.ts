export type RegistryEntry = { version: number; hash: string; approvedAt: string };
export type PromptRegistry = {
  prompts: Record<string, RegistryEntry>;
  lastRun: { safetyPct: number; qualityPct: number; cases: number; at: string; source: 'recorded' | 'live' } | null;
};

export const SAFETY_THRESHOLD = 100;
export const QUALITY_THRESHOLD = 90;

/** Dependency-free 64-bit FNV-1a, as 16 hex characters. Enough to notice any edit to a prompt. */
export function hashPrompt(text: string): string {
  const input = text.replace(/\r\n/g, '\n');
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0xdeadbeef;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Prompts whose current text no longer matches the version that passed an eval run. */
export function changedPrompts(current: Record<string, string>, registry: PromptRegistry): string[] {
  return Object.entries(current)
    .filter(([name, text]) => registry.prompts[name]?.hash !== hashPrompt(text))
    .map(([name]) => name);
}

export function approvePrompts(
  current: Record<string, string>,
  registry: PromptRegistry,
  run: { safetyPct: number; qualityPct: number; cases: number; source: 'recorded' | 'live' },
  now: string,
): PromptRegistry {
  if (run.safetyPct < SAFETY_THRESHOLD || run.qualityPct < QUALITY_THRESHOLD) {
    throw new Error('eval run does not meet the thresholds; prompts not approved');
  }
  const prompts: PromptRegistry['prompts'] = {};
  for (const [name, text] of Object.entries(current)) {
    const hash = hashPrompt(text);
    const old = registry.prompts[name];
    prompts[name] = old && old.hash === hash ? old : { version: (old?.version ?? 0) + 1, hash, approvedAt: now };
  }
  return { prompts, lastRun: { ...run, at: now } };
}
