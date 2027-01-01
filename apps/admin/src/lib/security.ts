/** The security log as the server reports it (migration 560), and the words staff read. */
import { z } from 'zod';

const n = z.coerce.number();
const severity = z.enum(['critical', 'high', 'medium', 'low']);
const details = z.record(z.unknown());
const eventSchema = z.object({
  id: n, at: z.string(), last_at: z.string(), times: n, kind: z.string(), title: z.string(), severity, user_id: z.string().nullable(), name: z.string().nullable(), staff: z.boolean(),
  ip: z.string().nullable(), device: z.string(), details, status: z.enum(['open', 'acknowledged', 'resolved']), decided_at: z.string().nullable(), decided_by: z.string().nullable(), note: z.string(),
});
export type SecurityEvent = z.infer<typeof eventSchema>;
export const bellSchema = z.discriminatedUnion('allowed', [
  z.object({ allowed: z.literal(false) }),
  z.object({ allowed: z.literal(true), on: z.boolean(), unread: n, critical: n, items: z.array(eventSchema) }),
]);
export const logSchema = z.object({
  on: z.boolean(), auto_on: z.boolean(), is_super: z.boolean(), keep_days: n, counts: z.object({ critical: n, high: n, medium: n, low: n }),
  kinds: z.array(z.object({ key: z.string(), name: z.string() })), total: n, rows: z.array(eventSchema),
});
export type SecurityLog = z.infer<typeof logSchema>;
const blockType = z.enum(['ip', 'device', 'user', 'phone']);
export type BlockType = z.infer<typeof blockType>;
export const setupSchema = z.object({
  on: z.boolean(), auto_on: z.boolean(), is_super: z.boolean(), my_ip: z.string(),
  rules: z.array(z.object({ key: z.string(), name: z.string(), explains: z.string(), severity, threshold: n, minutes: n, response: z.enum(['off', 'alert', 'block']), blocks: z.string() })),
  blocks: z.array(z.object({ id: z.string(), type: blockType, value: z.string(), name: z.string().nullable(), reason: z.string(), source: z.enum(['auto', 'manual']), by: z.string().nullable(), created_at: z.string(), expires_at: z.string().nullable(), live: z.boolean(), lift_reason: z.string() })),
  allow: z.array(z.object({ id: z.string(), type: z.string(), value: z.string(), label: z.string(), created_at: z.string() })),
  people: z.array(z.object({ user_id: z.string(), name: z.string().nullable(), role: z.string(), on: z.boolean() })),
});
export type SecuritySetup = z.infer<typeof setupSchema>;
export type SecurityRule = SecuritySetup['rules'][number];
export type SecurityBlock = SecuritySetup['blocks'][number];

export const BLOCK_WORDS: Record<BlockType, string> = { ip: 'Internet address', device: 'Device', user: 'Account', phone: 'WhatsApp number' };
export const RESPONSE_WORDS = { off: 'Off', alert: 'Alert only', block: 'Block by itself' } as const;
export const BLOCK_TIMES = [['60', '1 hour'], ['360', '6 hours'], ['1440', '1 day'], ['10080', '7 days'], ['43200', '30 days'], ['', 'For good (super admin)']] as const;

const word = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
/** What happened, in one line. Only the fields we know: a new one is never printed raw. */
export function eventLine(event: Pick<SecurityEvent, 'details' | 'times'>): string {
  const d = event.details;
  const parts = [
    word(d.count) && `${word(d.count)} in ${word(d.minutes)} minutes`, word(d.device), word(d.where) && `In ${word(d.where).replace(/_/g, ' ')}`, word(d.from) && `Said to be ${word(d.from)}`,
    word(d.role) && `Role: ${word(d.role).replace(/_/g, ' ')}`, word(d.status) && `Now ${word(d.status)}`, word(d.permission) && `Permission: ${word(d.permission).replace(/_/g, ' ')}`,
    d.change === 'delete' ? 'Taken away' : '', word(d.rule), word(d.key) && `${word(d.key).replace(/_/g, ' ')}${typeof d.enabled === 'boolean' ? (d.enabled ? ' on' : ' off') : ''}`,
    !d.key && word(d.action) ? word(d.action).replace(/_/g, ' ') : '', event.times > 1 ? `Seen ${event.times} times` : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

const PROBLEMS: [string, string][] = [
  ['reason_required', 'Say why, in at least 5 characters.'], ['not_yourself', 'That is you: blocking it would lock you out.'], ['staff_protected', 'Staff can only be blocked by a super admin, and the last super admin never.'],
  ['on_allowlist', 'That is on the staff list. Take it off there first.'], ['value_invalid', 'That does not look right. Check it and try again.'], ['alert_only', 'This detector can only alert.'],
  ['rule_invalid', 'Use 1 to 10,000 times, in 1 to 1,440 minutes.'], ['permission_denied', 'Your role cannot do this.'],
];
export const securityProblem = (message: string): string => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'That did not work. Nothing was changed.';
