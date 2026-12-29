import { z } from 'zod';

/** What admin_payout_approvals returns: the settings, and the requests for the payouts asked about. */
export const approvalsSchema = z.object({
  enabled: z.boolean(),
  threshold_minor: z.number().int(),
  expiry_hours: z.number().int(),
  requests: z.array(z.object({
    id: z.string(),
    payout_id: z.string(),
    status: z.enum(['waiting', 'approved', 'rejected', 'cancelled', 'expired', 'void']),
    method: z.enum(['manual', 'transfer']),
    amount_minor: z.number().int(),
    fee_minor: z.number().int(),
    part_count: z.number().int().optional(),
    /** All the parts together: what the limit is compared with. */
    whole_minor: z.number().int().optional(),
    requested_by: z.string().nullable(),
    requested_at: z.string(),
    expires_at: z.string(),
    decided_by: z.string().nullable(),
    decided_at: z.string().nullable(),
    reason: z.string().nullable(),
    vendor_code: z.string().nullable(),
    settlement_state: z.string(),
    bank_verified: z.boolean(),
    account_last4: z.string().nullable(),
    mine: z.boolean(),
    can_approve: z.boolean(),
    can_cancel: z.boolean(),
  })),
});
export type Approvals = z.infer<typeof approvalsSchema>;
export type ApprovalRequest = Approvals['requests'][number];

export const openRequest = (approvals: Approvals | null, payoutId: string): ApprovalRequest | undefined =>
  approvals?.requests.find((r) => r.payout_id === payoutId && r.status === 'waiting');

/** Only for the button's words: the server decides. Give it the whole amount when the vendor is paid in parts. */
export const needsApproval = (approvals: Approvals | null, wholeMinor: number): boolean =>
  Boolean(approvals?.enabled) && wholeMinor >= (approvals?.threshold_minor ?? 0);

const VOID_REASONS: Record<string, string> = {
  payout_changed: 'The payout changed after the request.',
  payout_stopped: 'The payout was stopped by an open issue.',
  bank_account_changed: 'The vendor’s bank account changed after the request.',
  settlement_changed: 'The settlement of the payment changed after the request.',
  amount_changed: 'The amount to pay changed after the request.',
  method_changed: 'The way it would be paid changed after the request.',
};
export const voidReason = (code: string | null): string => VOID_REASONS[code ?? ''] ?? 'Something about the payout changed after the request.';

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });

/** One request as lines of the trail: who asked, and how it ended. */
export function trailLines(r: ApprovalRequest): string[] {
  const lines = [`Requested by ${r.requested_by ?? 'staff'}, ${when(r.requested_at)}`];
  const at = r.decided_at ? `, ${when(r.decided_at)}` : '';
  if (r.status === 'approved') lines.push(`Approved by ${r.decided_by ?? 'staff'}${at}`);
  if (r.status === 'rejected') lines.push(`Rejected by ${r.decided_by ?? 'staff'}${at}: ${r.reason ?? ''}`);
  if (r.status === 'cancelled') lines.push(`Cancelled by ${r.decided_by ?? 'staff'}${at}`);
  if (r.status === 'expired') lines.push(`Expired without an answer${at}`);
  if (r.status === 'void') lines.push(`Void${at}. ${voidReason(r.reason)}`);
  return lines;
}
