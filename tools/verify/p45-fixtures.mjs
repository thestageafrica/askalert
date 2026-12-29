/** Shared setup for the Plug Track scenarios (563 on). */
import { randomInt, randomUUID } from 'node:crypto';
import { JOB, fixedBookingInService, makeWorld } from './p13x-fixtures.mjs';
import { finishWork, rpc, row } from './p44-fixtures.mjs';

export const phone = () => `+23490${String(randomInt(10_000_000, 99_999_999))}`;
export const service = async (ctx, sql, args = []) => (await ctx.as({ role: 'service_role' }, (x) => x.query(sql, args))).rows[0]?.r;
const flip = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
/** Plug can be turned on only after the privacy confirmation is on record. */
const confirmPrivacy = (ctx) => ctx.admin.query("insert into public.legal_signoffs (scope, recorded_by, reference_note) select 'plug_privacy', gen_random_uuid(), 'Made by a scenario so that Plug can be on' where not exists (select 1 from public.legal_signoffs where scope = 'plug_privacy')");
export const plugOn = async (ctx) => { await confirmPrivacy(ctx); await flip(ctx, 'plug_enabled', true); await flip(ctx, 'plug_referral_code_field', true); };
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

export const run = (ctx) => service(ctx, 'select public.plug_run(2000) as r');
export const check = async (ctx, who) => (await row(ctx, 'select public.plug_check((select id from public.plug_referrals where invitee_user_id = $1)) as r', [who.userId])).r;
export const rewards = async (ctx, who) =>
  (await ctx.admin.query('select * from public.plug_rewards where user_id = $1 order by step, kind desc, created_at', [who.userId])).rows;
/** Short form: "2 CREDIT VESTED". */
export const brief = async (ctx, who) => (await rewards(ctx, who)).map((r) => `${r.step} ${r.kind} ${r.status}`);
export const wallet = async (ctx, who, mode = 'buyer') =>
  (await row(ctx, 'select balance_minor as n from public.credit_wallets where user_id = $1 and mode = $2', [who.userId, mode]))?.n ?? 0;
/** Moves a friend's verification back in time. */
export const age = (ctx, who, days) =>
  ctx.admin.query('with p as (update public.verified_phones set verified_at = verified_at - make_interval(days => $2) where user_id = $1) update public.plug_referrals set verified_at = verified_at - make_interval(days => $2) where invitee_user_id = $1', [who.userId, days]);
/** A new person with a live request, who came with this code. */
export async function friend(ctx, code) {
  const w = await makeWorld(ctx);
  const who = { userId: w.buyer.userId ?? w.buyer, w };
  const out = await attach(ctx, who, code);
  if (out !== 'applied') throw new Error(`not attached: ${out}`);
  await verify(ctx, who);
  await check(ctx, who);
  return who;
}
export async function activeFriend(ctx, code) {
  const who = await friend(ctx, code);
  await age(ctx, who, 8);
  await check(ctx, who);
  return who;
}
/** An active friend whose first job is paid, and done unless told otherwise. `x` works with the Phase 17 helpers. */
export async function workingFriend(ctx, code, { done = true, amount = JOB } = {}) {
  const who = await activeFriend(ctx, code);
  const job = await fixedBookingInService(ctx, who.w, amount);
  who.x = { ...job, w: who.w, buyer: who.w.buyer, ops: who.w.ops, requestId: who.w.created.request_id };
  if (done) await finishWork(ctx, who.x);
  await check(ctx, who);
  return who;
}
/** The job ended long ago, warranty included. */
export const pastWarranty = (ctx, who) =>
  ctx.admin.query("update public.bookings set completed_at = completed_at - interval '400 days', warranty_starts_at = warranty_starts_at - interval '400 days', warranty_ends_at = warranty_ends_at - interval '400 days' where id = $1", [who.x.bookingId]);
export async function clearedFriend(ctx, code, options) {
  const who = await workingFriend(ctx, code, options);
  await pastWarranty(ctx, who);
  await check(ctx, who);
  return who;
}
/** Another friend at a given stage, without the work of a real job. */
export async function placed(ctx, ref, status, mode = 'buyer') {
  const who = await person(ctx, { verified: true });
  await ctx.admin.query(
    `insert into public.plug_referrals (referrer_user_id, referrer_mode, invitee_user_id, code_id, source, status, joined_at, verified_at, active_at, cleared_at)
     select $1, $2, $3, id, 'TYPED', $4, now(), now(), case when $4 in ('ACTIVE', 'CLEARED') then now() end, case when $4 = 'CLEARED' then now() end from public.plug_codes where user_id = $1 limit 1`,
    [ref.userId, mode, who.userId, status]);
  return who;
}
export const refresh = (ctx, who, mode = 'buyer') => ctx.admin.query('select public.plug_refresh($1, $2)', [who.userId, mode]);
/** What the plug-code function and the link server ask the database for. */
export const ticketFor = (ctx, code, { source = 'TYPED', mode = 'buyer' } = {}) =>
  source === 'TYPED'
    ? service(ctx, 'select public.plug_ticket($1, null, $2, $3) as r', [code, source, mode])
    : service(ctx, 'select public.plug_ticket(null, (public.plug_link_open($1)->>\'id\')::uuid, $2, $3) as r', [code, source, mode]);
/** A WhatsApp identity with no account. Give `userId` for someone known only by a WhatsApp user ID. */
export async function sender(ctx, { bsuid = null } = {}) {
  const key = bsuid ? `+999${String(randomInt(1_000_000, 9_999_999))}${String(randomInt(1_000, 9_999))}` : phone();
  const id = (await ctx.admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash, bsuid_hash, last_inbound_at) values ($1, $2, $3, now()) returning id', [key, bsuid ? null : randomUUID(), bsuid])).rows[0].id;
  return { id, key };
}
export const join = (ctx, identityId, code) => service(ctx, 'select public.plug_join_from_whatsapp($1, $2) as r', [identityId, code]);
