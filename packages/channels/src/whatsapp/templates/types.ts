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
  category: z.literal('UTILITY'),
  body: z.string().min(1).max(1024),
  variableNames: z.array(z.string().min(1)),
  buttons: z.array(templateButtonSchema).default([]),
  exampleValues: z.record(z.string()).default({}),
  audience: z.enum(['buyer', 'vendor']),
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
  | 'request_received'
  | 'quotes_ready'
  | 'lead_alert'
  | 'booking_confirmed'
  | 'payment_issue'
  | 'reminder'
  | 'claim_update'
  | 'signin_link';

export const EVENT_TO_TEMPLATE: Record<NotificationTemplateEvent, string> = {
  request_received: 'askalert_request_received',
  quotes_ready: 'askalert_quotes_ready',
  lead_alert: 'askalert_vendor_lead',
  booking_confirmed: 'askalert_booking_confirmed',
  payment_issue: 'askalert_payment_update',
  reminder: 'askalert_job_reminder',
  claim_update: 'askalert_claim_update',
  signin_link: 'askalert_signin_link',
};
