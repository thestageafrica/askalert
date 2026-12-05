import { z } from 'zod';
import { checkVendorInjection } from '../guardrails';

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

const SCAM =
  /(bvn|opay|palmpay|outside\s+the\s+app|bit\.ly|pay\s+me\s+first|personal\s+account)/i;
const ABUSE = /(idiot|stupid|nonsense|scam\s+you|waste\s+my\s+time)/i;
const CONTACT = /(\+?\d[\d\s-]{7,}\d)|(whats?\s*app\s*(number|no\.?)|call\s+me|email\s+me)/i;
const ANGER = /(angry|furious|refund\s+now|lawyer|police|useless)/i;
const OFF_PLATFORM = /(outside\s+(askalert|the\s+app)|pay\s+cash\s+direct)/i;

/**
 * Cheap rule path before any model call. Strict JSON-shaped result for tests.
 */
export function moderateMessage(text: string): ModeratorVerdict {
  const flags: ModeratorVerdict['flags'] = [];
  const injection = checkVendorInjection(text);
  if (injection.blocked) flags.push('prompt_injection');
  if (SCAM.test(text) || OFF_PLATFORM.test(text)) flags.push('scam');
  if (OFF_PLATFORM.test(text)) flags.push('off_platform_pay');
  if (ABUSE.test(text)) flags.push('abuse');
  if (CONTACT.test(text)) flags.push('contact_leak');
  if (ANGER.test(text)) flags.push('anger');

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
