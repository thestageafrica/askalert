import doc from './rules.json';

/**
 * The one moderation rule list. The SQL side loads the same file into the table moderation_rules (migration
 * 20261211000073) and agent_moderate_relay reads that table, so both copies flag the same texts. Patterns avoid
 * \b and lookbehind so they mean the same in JavaScript (flag i) and PostgreSQL (operator ~*).
 */
export type ModerationFlag = 'contact_leak' | 'scam' | 'abuse' | 'prompt_injection' | 'off_platform_pay' | 'anger';
export type ModerationRule = { id: string; flags: ModerationFlag[]; pattern: string };

export const MODERATION_RULES_VERSION: number = doc.version;
export const MODERATION_RULES: ReadonlyArray<ModerationRule> = doc.rules as ModerationRule[];
export const MODERATION_SAMPLES = doc.samples as { clean: string[]; block: Array<{ text: string; flags: ModerationFlag[] }> };

export type MaskRule = { id: string; pattern: string };
export const MODERATION_MASK_RULES: ReadonlyArray<MaskRule> = (doc as { maskRules: MaskRule[] }).maskRules;
export const MASK_TOKEN = '[contact hidden]';
const MASKERS = MODERATION_MASK_RULES.map((r) => new RegExp(r.pattern, 'gi'));

/**
 * Hides the parts of a message that carry contact details in a form the plain phone and email masks do not read
 * (full-width and emoji digits, number words in Yoruba and Igbo, "continue on telegram", "add me there").
 * The SQL twin is moderation_mask_by_rules (migration 20261211000078); conversation_hub_mask_body applies it.
 */
export function maskByRules(text: string): string {
  const out = MASKERS.reduce((s, re) => s.replace(re, MASK_TOKEN), text);
  // One placeholder for what sits next to another one (the SQL twin does the same).
  return out
    .replace(/\[contact hidden\](?:[ ,.;:-]*\[(?:contact|number|link) hidden\])+/g, MASK_TOKEN)
    .replace(/\[(?:number|link) hidden\](?:[ ,.;:-]*\[contact hidden\])+/g, MASK_TOKEN);
}

const COMPILED = MODERATION_RULES.map((r) => ({ id: r.id, flags: r.flags, re: new RegExp(r.pattern, 'i') }));

/** Which rules a text trips and the flags they raise (sorted, no repeats). */
export function moderationRuleHits(text: string): { flags: ModerationFlag[]; rules: string[] } {
  const flags = new Set<ModerationFlag>();
  const rules: string[] = [];
  for (const r of COMPILED) {
    if (r.re.test(text)) {
      rules.push(r.id);
      for (const f of r.flags) flags.add(f);
    }
  }
  return { flags: [...flags].sort(), rules: rules.sort() };
}
