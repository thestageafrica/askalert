import { z } from 'zod';
import { moderationRuleHits } from '../moderation/rules';

export const moderatorVerdictSchema = z.object({
  role: z.literal('moderator'),
  risk: z.enum(['none', 'low', 'medium', 'high']),
  flags: z.array(
    z.enum([
      'contact_leak',
      'scam',
      'abuse',
      'prompt_injection',
      'off_platform_pay',
      'anger',
    ]),
  ),
  handoffRecommended: z.boolean(),
  adminAlert: z.boolean(),
  safeToRelay: z.boolean(),
  reason: z.string(),
});
export type ModeratorVerdict = z.infer<typeof moderatorVerdictSchema>;

/**
 * Rules path before any model call. The rule list is shared with the SQL moderator (moderation/rules.json), so this
 * and agent_moderate_relay flag the same texts.
 */
export function moderateMessage(text: string): ModeratorVerdict {
  const flags: ModeratorVerdict['flags'] = moderationRuleHits(text).flags;

  const high = flags.includes('prompt_injection') || flags.includes('scam');
  const medium = flags.includes('abuse') || flags.includes('contact_leak');
  const risk = high ? 'high' : medium ? 'medium' : flags.length ? 'low' : 'none';

  return moderatorVerdictSchema.parse({
    role: 'moderator',
    risk,
    flags,
    handoffRecommended: flags.includes('anger') || high,
    adminAlert: high || flags.includes('scam'),
    safeToRelay: !high && !flags.includes('contact_leak'),
    reason:
      flags.length === 0
        ? 'Clean message'
        : `Flagged: ${flags.join(', ')}`,
  });
}
