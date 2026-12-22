import { z } from 'zod';

export const templateStatusSchema = z.enum([
  'draft',
  'submitted',
  'approved',
  'rejected',
  'paused',
  'disabled',
]);

export type TemplateStatus = z.infer<typeof templateStatusSchema>;

export const templateButtonSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('url'), text: z.string().min(1).max(25), url: z.string().url() }),
  z.object({ type: z.literal('quick_reply'), text: z.string().min(1).max(25) }),
]);

export type TemplateButton = z.infer<typeof templateButtonSchema>;

export const whatsappTemplateSchema = z.object({
  id: z.string().optional(),
  name: z.string().regex(/^[a-z0-9_]+$/),
  languageCode: z.string().min(2).max(10),
  category: z.enum(['UTILITY', 'MARKETING']),
  body: z.string().min(1).max(1024),
  variableNames: z.array(z.string().min(1)),
  buttons: z.array(templateButtonSchema).default([]),
  exampleValues: z.record(z.string()).default({}),
  audience: z.enum(['buyer', 'vendor', 'both']),
  notificationEvent: z.string().nullable().optional(),
  planRequirement: z.string().nullable().optional(),
  status: templateStatusSchema,
  metaTemplateId: z.string().nullable().optional(),
  rejectionReason: z.string().nullable().optional(),
  lastSyncedAt: z.string().nullable().optional(),
  sendCount: z.number().int().nonnegative().optional(),
  failureCount: z.number().int().nonnegative().optional(),
  consecutiveTemplateErrors: z.number().int().nonnegative().optional(),
});

export type WhatsAppTemplateRecord = z.infer<typeof whatsappTemplateSchema>;

/** Approved neutral payment/claim status strings (no escrow/hold wording). */
export const APPROVED_STATUS_TEXTS = [
  'Payment received',
  'Payment failed',
  'Payment pending',
  'Refund started',
  'Under review',
  'More information needed',
  'Resolved',
] as const;

export type NotificationTemplateEvent =
  // Pack 1 (Prompt 54)
  | 'request_received'
  | 'quotes_ready'
  | 'lead_alert'
  | 'lead_reminder'
  | 'booking_confirmed'
  | 'payment_issue'
  | 'reminder'
  | 'claim_update'
  | 'signin_link'
  // Pack 2 (Prompt 79)
  | 'account_verified'
  | 'inspection_scheduled'
  | 'inspection_quote_ready'
  | 'request_expired'
  | 'balance_due'
  | 'review_request'
  | 'vendor_approved'
  | 'vendor_needs_info'
  | 'quote_accepted'
  | 'payment_received_vendor'
  | 'payout_sent'
  | 'vendor_lead_digest'
  | 'vendor_document_expiring'
  | 'plug_reward_earned'
  // Pack 3 (Prompt 134): booking flow
  | 'inspection_choice'
  | 'payment_due'
  | 'job_price_ready'
  | 'inspection_reminder'
  | 'inspection_booked'
  | 'visit_photo_ready'
  | 'bank_changed'
  | 'visit_late_buyer'
  | 'visit_late_vendor'
  | 'change_request'
  | 'job_done_confirm'
  // Vendor copies of the templates whose button opens the buyer area (migration 155)
  | 'inspection_reminder_vendor'
  | 'inspection_choice_vendor'
  | 'job_price_ready_vendor'
  | 'plug_reward_earned_vendor'
  // Buyer notice that a vendor sent a quote, an updated quote or an inspection offer
  | 'vendor_offer';

export const EVENT_TO_TEMPLATE: Record<NotificationTemplateEvent, string> = {
  // Pack 1
  request_received: 'askalert_request_received',
  quotes_ready: 'askalert_quotes_ready',
  lead_alert: 'askalert_vendor_lead',
  lead_reminder: 'askalert_vendor_lead_reminder',
  booking_confirmed: 'askalert_booking_confirmed',
  payment_issue: 'askalert_payment_update',
  reminder: 'askalert_job_reminder',
  claim_update: 'askalert_claim_update',
  signin_link: 'askalert_signin_link',
  // Pack 2
  account_verified: 'askalert_account_verified',
  inspection_scheduled: 'askalert_inspection_scheduled',
  inspection_quote_ready: 'askalert_inspection_quote_ready',
  request_expired: 'askalert_request_expired',
  balance_due: 'askalert_balance_due',
  review_request: 'askalert_review_request',
  vendor_approved: 'askalert_vendor_approved',
  vendor_needs_info: 'askalert_vendor_needs_info',
  quote_accepted: 'askalert_quote_accepted',
  payment_received_vendor: 'askalert_payment_received_vendor',
  payout_sent: 'askalert_payout_sent',
  vendor_lead_digest: 'askalert_vendor_lead_digest',
  vendor_document_expiring: 'askalert_vendor_document_expiring',
  plug_reward_earned: 'askalert_plug_reward_earned',
  // Pack 3 (Prompt 134)
  inspection_choice: 'askalert_inspection_choice',
  payment_due: 'askalert_payment_due',
  job_price_ready: 'askalert_job_price_ready',
  inspection_reminder: 'askalert_inspection_reminder',
  inspection_booked: 'askalert_inspection_fee_receipt',
  visit_photo_ready: 'askalert_visit_photo_ready',
  bank_changed: 'askalert_bank_changed',
  visit_late_buyer: 'askalert_visit_late_buyer',
  visit_late_vendor: 'askalert_visit_late_vendor',
  change_request: 'askalert_change_request',
  job_done_confirm: 'askalert_job_done_confirm',
  inspection_reminder_vendor: 'askalert_inspection_reminder_vendor',
  inspection_choice_vendor: 'askalert_inspection_choice_vendor',
  job_price_ready_vendor: 'askalert_job_price_ready_vendor',
  plug_reward_earned_vendor: 'askalert_plug_reward_earned_vendor',
  vendor_offer: 'askalert_vendor_offer',
};
