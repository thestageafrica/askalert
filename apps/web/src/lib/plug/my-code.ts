/** The caller's own invite code. It lives in this screen's memory only. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import { getSiteUrl } from '../site';
import type { SignUpSide } from './referral-code';

const codeSchema = z.object({ code: z.string().length(8).nullable(), need: z.string().optional() });
export type MyCode = { code: string | null; needsNumber: boolean };

async function ask(name: 'my_plug_code' | 'plug_regenerate_code', mode: SignUpSide): Promise<{ data: MyCode | null; error: string | null }> {
  const client = authClient() as unknown as SupabaseClient | null;
  const { data, error } = (await client?.rpc(name, { p_mode: mode })) ?? { data: null, error: { message: 'offline' } };
  const parsed = codeSchema.safeParse(data);
  if (error || !parsed.success) return { data: null, error: error?.message ?? 'failed' };
  return { data: { code: parsed.data.code, needsNumber: parsed.data.need === 'verify' }, error: null };
}
export const loadMyCode = (mode: SignUpSide) => ask('my_plug_code', mode);
export const newCode = (mode: SignUpSide) => ask('plug_regenerate_code', mode);

export const inviteUrl = (code: string): string => `${getSiteUrl()}/p/${code}`;
/** The words come from the server, where staff can change them. The code and the link go in here. */
export const inviteMessage = (words: string, code: string): string => words.replaceAll('{code}', code).replaceAll('{link}', inviteUrl(code));
export const nudgeMessage = 'Hi! Have you tried AskAlert yet? Send your first request and see the prices vendors give you.';
/** Opens the person's own WhatsApp. They pick who gets it and press send themselves. */
export const waShare = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`;
