/** Finding vendors: prospects, invite links and the numbers. The server decides who may read what. */
import { z } from 'zod';
import { publicSite } from '@askalert/core';

export const STAGES = ['found', 'contacted', 'replied', 'invited', 'signed_up', 'approved', 'first_quote', 'first_booking'] as const;
export type Stage = (typeof STAGES)[number];
export const HAND_STAGES: readonly Stage[] = ['found', 'contacted', 'replied', 'invited'];
export const STAGE_NAMES: Record<Stage, string> = {
  found: 'Found', contacted: 'Contacted', replied: 'Replied', invited: 'Invited', signed_up: 'Signed up', approved: 'Approved', first_quote: 'First quote', first_booking: 'First booking',
};
export const CONSENT_NAMES = { not_asked: 'Not asked yet', agreed: 'Agreed that we keep their details', refused: 'Refused' } as const;

const stage = z.enum(STAGES);
const consent = z.enum(['not_asked', 'agreed', 'refused']);
export const sourcesSchema = z.array(z.object({ key: z.string(), label: z.string(), active: z.boolean() }));
export type Source = z.infer<typeof sourcesSchema>[number];

const prospectRow = z.object({
  id: z.string(), ref: z.string(), source: z.string(), category: z.string().nullable(), service: z.string().nullable(), area: z.string().nullable(), stage, consent,
  do_not_contact: z.boolean(), mine: z.boolean().nullable(), has_owner: z.boolean(), has_contact: z.boolean(), has_place: z.boolean(), vendor_profile_id: z.string().nullable(),
  last_activity_at: z.string(), created_at: z.string(),
});
export type ProspectRow = z.infer<typeof prospectRow>;
export const prospectsSchema = z.object({ total: z.number().int(), rows: z.array(prospectRow) });
export const prospectSchema = prospectRow.omit({ has_contact: true, has_place: true }).extend({
  notes: z.string(), google_place_id: z.string().nullable(), place_outcome: z.string().nullish(), deletes_at: z.string().nullable(),
  contact: z.object({ name: z.string().nullable(), phone: z.string().nullable(), other: z.string().nullable(), typed_at: z.string() }).nullable(),
  history: z.array(z.object({ from: z.string().nullable(), to: stage, by_staff: z.boolean(), at: z.string() })),
  invites: z.array(z.object({ id: z.string(), code: z.string(), revoked: z.boolean(), created_at: z.string() })),
});
export type Prospect = z.infer<typeof prospectSchema>;

export const invitesSchema = z.array(z.object({ id: z.string(), code: z.string(), source: z.string(), label: z.string(), recruiter: z.boolean(), revoked: z.boolean(), created_at: z.string(), signed_up: z.number().int() }));
export type Invite = z.infer<typeof invitesSchema>[number];

export const supplyReportSchema = z.object({
  by: z.enum(['source', 'place']),
  rows: z.array(z.object({ group: z.string(), area: z.string().nullable(), reached: z.array(z.number().int()).length(8), hours_to_approval: z.coerce.number().nullable(), active_30: z.number().int() })),
});
export type SupplyReportRow = z.infer<typeof supplyReportSchema>['rows'][number];

/** The link a person shares from their own phone. It carries a tracking code and nothing about anyone. */
export const inviteLink = (code: string): string => `${publicSite(process.env.NEXT_PUBLIC_SITE_URL)}/join/?i=${code}`;

/** Of those who reached one stage, how many reached the next. */
export const conversion = (from: number, to: number): string => (from === 0 ? '' : `${Math.round((to / from) * 100)}%`);

export const plain = (slug: string | null): string => {
  const text = (slug ?? '').split(':').pop()!.replaceAll(/[-_]/g, ' ').trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : 'Not set';
};

const PROBLEMS: [string, string][] = [
  ['permission_denied', 'Your role cannot do this.'],
  ['own_contact_required', 'Tick the box that says these details came from the person.'],
  ['notes_have_contact', 'Put phone numbers and email addresses in the contact fields, not here.'],
  ['already_listed', 'This person or place is already on the list.'],
  ['said_no_before', 'This person asked us not to contact them. They cannot be added again.'],
  ['do_not_contact', 'This person asked us not to contact them.'],
  ['invalid_phone', 'Check the phone number.'],
  ['source_exists', 'There is already a source with that name.'],
  ['source_unknown', 'Pick a source.'],
  ['label_required', 'Type a name of 2 to 60 letters.'],
  ['already_signed_up', 'They have signed up. The stages after that move by themselves.'],
  ['outcome_required', 'Say what happened.'],
  ['invalid_place', 'Search again and pick the place.'],
  ['reason_required', 'Give a reason of at least 5 letters.'],
  ['text_too_long', 'That text is too long.'],
  ['prospect_unknown', 'This prospect was deleted.'],
];
export const supplyProblem = (message: string): string => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'Something went wrong. Try again.';

export const BAND_NAMES: Record<string, string> = { none: 'No budget given', under_20k: 'Under ₦20,000', '20k_50k': '₦20,000 to ₦50,000', '50k_200k': '₦50,000 to ₦200,000', over_200k: '₦200,000 and more' };
const demandRow = z.object({
  category: z.string(), service: z.string().nullable(), area: z.string(), week: z.string(), waiting: z.number(), nobody: z.number(), asked: z.number(), oldest_hours: z.number(),
  approved: z.number(), approved_here: z.number(), bands: z.record(z.number()), why: z.record(z.number()).default({}),
});
export const demandBoardSchema = z.object({ gate: z.number(), rows: z.array(demandRow) });
export type DemandRow = z.infer<typeof demandRow> & { gate: number };
const recruitTask = z.object({
  id: z.string(), ref: z.string(), category: z.string(), area: z.string(), waiting: z.number(), vendors: z.number(), gate: z.number(), mine: z.boolean(), taken: z.boolean(),
  opened_at: z.string(), closed_at: z.string().nullable(), closed_reason: z.string().nullable(),
});
export const recruitTasksSchema = z.array(recruitTask);
export type RecruitTask = z.infer<typeof recruitTask>;
