import { z } from 'zod';

export const conciergeFactsSchema = z.object({
  requestRef: z.string().nullable(),
  categorySlug: z.string().nullable(),
  lifecycle: z.string().nullable(),
  quoteCount: z.number().int().nonnegative(),
  bookingStatus: z.string().nullable(),
  vendorsContacted: z.number().int().nonnegative().nullable(),
});
export type ConciergeFacts = z.infer<typeof conciergeFactsSchema>;

export const conciergeReplySchema = z.object({
  role: z.literal('buyer_concierge'),
  kind: z.enum(['status', 'faq', 'off_topic', 'handoff', 'clarify']),
  body: z.string(),
  buttons: z.array(z.object({ id: z.string(), title: z.string() })).max(3),
  confidence: z.number().min(0).max(1),
  handoff: z.boolean(),
});
export type ConciergeReply = z.infer<typeof conciergeReplySchema>;

const STATUS =
  /(any\s+update|status|how\s+far|where\s+is|progress|quotes?\s+ready|plumber|vendor)/i;
const HUMAN = /(human|person|agent|talk\s+to\s+(someone|a\s+person)|customer\s+care)/i;
const OFF =
  /(crypto|bitcoin|lottery|homework|write\s+code|weather|football|politics)/i;

/**
 * Rule-first buyer concierge. Uses only provided facts — never invents prices.
 */
export function answerBuyerConcierge(
  question: string,
  facts: ConciergeFacts,
): ConciergeReply {
  const clean = question.trim();
  if (HUMAN.test(clean) || /angry|furious|refund/i.test(clean)) {
    return conciergeReplySchema.parse({
      role: 'buyer_concierge',
      kind: 'handoff',
      body: 'I am connecting you to a team member. They will continue from here.',
      buttons: [{ id: 'wait', title: 'OK, wait' }],
      confidence: 0.95,
      handoff: true,
    });
  }
  if (OFF.test(clean)) {
    return conciergeReplySchema.parse({
      role: 'buyer_concierge',
      kind: 'off_topic',
      body: 'I can only help with your AskAlert request, quotes and booking.',
      buttons: [
        { id: 'status', title: 'Request status' },
        { id: 'human', title: 'Talk to a person' },
      ],
      confidence: 0.9,
      handoff: false,
    });
  }
  if (STATUS.test(clean) || clean.length < 4) {
    const quotes =
      facts.quoteCount === 0
        ? 'No quotes yet'
        : `${facts.quoteCount} quote${facts.quoteCount === 1 ? '' : 's'} in`;
    const contacted =
      facts.vendorsContacted != null
        ? `${facts.vendorsContacted} vendor${facts.vendorsContacted === 1 ? '' : 's'} contacted`
        : null;
    const parts = [
      facts.requestRef ? `Request ${facts.requestRef}` : 'Your request',
      facts.lifecycle ? `status: ${facts.lifecycle.replace(/_/g, ' ').toLowerCase()}` : null,
      contacted,
      quotes,
      facts.bookingStatus ? `booking: ${facts.bookingStatus}` : null,
    ].filter(Boolean);
    return conciergeReplySchema.parse({
      role: 'buyer_concierge',
      kind: 'status',
      body: `${parts.join(' · ')}.`,
      buttons: [
        { id: 'quotes', title: 'See quotes' },
        { id: 'human', title: 'Talk to a person' },
      ],
      confidence: 0.88,
      handoff: false,
    });
  }
  return conciergeReplySchema.parse({
    role: 'buyer_concierge',
    kind: 'clarify',
    body: 'Do you want the status of your request, or to speak with a person?',
    buttons: [
      { id: 'status', title: 'Status' },
      { id: 'human', title: 'Talk to a person' },
    ],
    confidence: 0.55,
    handoff: false,
  });
}
