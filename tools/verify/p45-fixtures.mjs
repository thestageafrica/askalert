/** Shared setup for the Plug Track scenarios (563 on). */
import { randomInt, randomUUID } from 'node:crypto';
import { rpc, row } from './p44-fixtures.mjs';

export const phone = () => `+23490${String(randomInt(10_000_000, 99_999_999))}`;
export const service = async (ctx, sql, args = []) => (await ctx.as({ role: 'service_role' }, (x) => x.query(sql, args))).rows[0]?.r;
const flip = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
export const plugOn = async (ctx) => { await flip(ctx, 'plug_enabled', true); await flip(ctx, 'plug_referral_code_field', true); };
export const plugOff = async (ctx) => { await flip(ctx, 'plug_enabled', false); await flip(ctx, 'plug_referral_code_field', false); };
export const set = (ctx, key, value) => ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, value]);
/** A new account, made the way the sign-up makes one. */
export async function person(ctx, { verified = false, meta = {} } = {}) {
  const userId = randomUUID();
  await ctx.admin.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [userId, `${userId}@plug.test`, JSON.stringify({ display_name: 'Plug Person', ...meta })]);
  const who = { userId };
  if (verified) who.phone = await verify(ctx, who);
  return who;
}
/** A code sent from WhatsApp, through the real function. */
export async function verify(ctx, who, number = phone(), identity = null) {
  const code = `AA-${randomUUID().slice(0, 6).toUpperCase()}`;
  await ctx.admin.query(
    `insert into public.phone_verification_codes (user_id, phone_e164, code_hash, expires_at) values ($1, $2, encode(extensions.digest($3::text, 'sha256'), 'hex'), now() + interval '5 minutes')`,
    [who.userId, number, code]);
  const out = await service(ctx, 'select public.complete_phone_verification_from_whatsapp($1, $2, $3, $4) as r', [number, code, `wamid.${randomUUID()}`, identity]);
  if (out.outcome !== 'verified') throw new Error(`not verified: ${out.outcome}`);
  return number;
}
/** Someone with a verified number and a code of their own. */
export async function referrer(ctx, mode = 'buyer') {
  const who = await person(ctx, { verified: true });
  return { ...who, code: (await rpc(ctx, who, 'select public.my_plug_code($1) as r', [mode])).code };
}
export const attach = async (ctx, who, code, source = 'TYPED') =>
  (await row(ctx, 'select public.plug_attach($1, public.plug_code_find($2), $3) as r', [who.userId, code, source])).r;
export const referralOf = (ctx, who) => row(ctx, 'select * from public.plug_referrals where invitee_user_id = $1', [who.userId]);
