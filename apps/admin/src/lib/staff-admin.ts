import { z } from 'zod';
import type { AdminUiRole } from '@askalert/db';
import { dbRoleToUi } from '@askalert/db';
import { adminBrowserClient } from './supabase-browser';
import { roleLabels } from './roles';

/** The step nothing in the app can do for you: the site sits behind Cloudflare Access. */
export const ACCESS_STEP = 'Add this email to the Cloudflare Access policy for admin.askalert.com before they sign in.';

export type DbRole = 'admin_super' | 'admin_operations' | 'admin_finance' | 'admin_support' | 'admin_readonly' | 'admin_content_writer';
export const DB_ROLES: readonly DbRole[] = ['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer'];

export const staffRoleLabel = (role: DbRole): string => roleLabels[dbRoleToUi(role) as AdminUiRole];

const invitationSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.enum(['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer']),
  note: z.string(),
  status: z.enum(['pending', 'accepted', 'expired', 'revoked', 'invalid']),
  created_at: z.string(),
  expires_at: z.string().nullable(),
  accepted_at: z.string().nullable(),
});
const staffSchema = z.object({
  user_id: z.string(),
  email: z.string().nullable(),
  name: z.string().nullable(),
  role: z.enum(['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer']),
  active: z.boolean(),
  two_factor: z.boolean(),
  last_sign_in_at: z.string().nullable(),
  self: z.boolean(),
});
const listSchema = z.object({ ok: z.literal(true), hours: z.number(), invitations: z.array(invitationSchema), staff: z.array(staffSchema) });

export type Invitation = z.infer<typeof invitationSchema>;
export type StaffMember = z.infer<typeof staffSchema>;
export type StaffList = z.infer<typeof listSchema>;

const replySchema = z.object({
  ok: z.boolean(),
  code: z.string().optional(),
  sent: z.boolean().optional(),
  email: z.string().optional(),
  existing: z.boolean().optional(),
  session: z.object({ access_token: z.string(), refresh_token: z.string() }).optional(),
});
export type StaffReply = z.infer<typeof replySchema>;

const MESSAGES: Record<string, string> = {
  malformed: 'That is not a valid email address.',
  trailing_dot: 'Remove the dot at the end of the email address.',
  typo: 'Check the ending of the email address. Did you mean .com?',
  bad_role: 'Choose a role.',
  already_open: 'There is already an open invitation for that email. Use Resend or Revoke.',
  already_staff: 'That email already belongs to a staff member. Change them in the staff list.',
  too_many_open: 'There are 10 open invitations. Revoke one first.',
  rate_limited: 'You have sent 3 invitations in the last hour. Try again later.',
  proof_needed: 'Enter your password and the 6-digit code from your authenticator app.',
  wrong_password: 'That password is not right.',
  wrong_code: 'That authenticator code is not right.',
  locked: 'Too many tries. Wait a while, then try again.',
  no_authenticator: 'Set up two-factor on your own account first.',
  not_open: 'This invitation is no longer open.',
  not_yourself: 'You cannot change your own account here.',
  last_super: 'This is the last super admin, so they cannot be changed or deactivated.',
  not_authorised: 'Only a super admin signed in with two-factor can do this.',
  too_short: 'Choose a longer password (at least 10 characters).',
  too_long: 'Choose a shorter password (72 characters at most).',
  too_common: 'That password is too common.',
  too_personal: 'Do not use your email, number or the word AskAlert in your password.',
};

export const staffMessage = (code: string | undefined): string => MESSAGES[code ?? ''] ?? 'That did not work. Try again.';

/** Every call goes to the admin-staff function. A stronger session it returns replaces this one. */
export async function adminStaff(body: Record<string, unknown>): Promise<StaffReply & Record<string, unknown>> {
  const client = adminBrowserClient();
  if (!client) return { ok: false, code: 'failed' };
  const { data, error } = await client.functions.invoke('admin-staff', { body });
  const parsed = replySchema.passthrough().safeParse(data);
  if (error || !parsed.success) return { ok: false, code: 'failed' };
  // Opening or accepting a link signs nobody in by itself; the page does that once it has read the reply.
  if (parsed.data.session && body.action !== 'accept') await client.auth.setSession(parsed.data.session);
  return parsed.data;
}

export async function loadStaff(): Promise<StaffList | null> {
  const parsed = listSchema.safeParse(await adminStaff({ action: 'list' }));
  return parsed.success ? parsed.data : null;
}

/** First letter and domain only, for audit rows written before addresses were stored masked. */
export function maskedPayload(action: string, payload: Record<string, unknown>): Record<string, unknown> {
  const email = payload.email;
  if (!action.startsWith('admin.invite') || typeof email !== 'string' || email.includes('***')) return payload;
  const [name = '', domain = ''] = email.split('@');
  return { ...payload, email: `${name.slice(0, 1)}***@${domain}` };
}
