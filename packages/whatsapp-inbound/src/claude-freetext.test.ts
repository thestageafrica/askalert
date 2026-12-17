import { describe, expect, it } from 'vitest';
import { parseFreeTextWithOptionalClaude } from './claude-freetext';

/**
 * Contract with the edge function: process-jobs reads the allowed ids back out of these instructions
 * (readAllowedOptions in packages/agent/src/claude/intake.ts) to check the model's answer. If this line
 * format changes, that check silently drops every id, so the format is pinned here.
 */
describe('free-text instructions list the allowed ids one JSON array per line', () => {
  it('has Categories, Types, Services and Locations lines of string arrays', async () => {
    let system = '';
    await parseFreeTextWithOptionalClaude('abeg i need somebody for my house o', {
      completeJson: async (input) => {
        system = input.system;
        return null;
      },
    });
    expect(system).not.toBe('');
    for (const name of ['Categories', 'Types', 'Services', 'Locations']) {
      const m = new RegExp(`^${name}: (\\[.*\\])\\s*$`, 'm').exec(system);
      expect(m, `${name} line`).not.toBeNull();
      const list = JSON.parse(m![1]!) as unknown;
      expect(Array.isArray(list) && list.length > 0 && list.every((x) => typeof x === 'string'), `${name} is a non-empty list of strings`).toBe(true);
    }
  });
});
