/** Join code fixtures for scenarios 500 to 503. */
import { randomInt, randomUUID } from 'node:crypto';
import * as club from './p38-fixtures.mjs';

export const LINK = (tail) => `https://chat.whatsapp.com/Scenario${tail}`;
export const phone = () => `+23480${String(randomInt(10_000_000, 99_999_999))}`;
export const start = (ctx, who, side, { consent = 'club_group_v1', device = randomUUID() } = {}) =>
  club.one(ctx, who, 'select public.club_join_code_start($1, $2, $3) as r', [side, consent, device]);
export const service = async (ctx, sql, args) => (await ctx.as({ role: 'service_role' }, (x) => x.query(sql, args))).rows[0].r;
export const send = (ctx, number, code, { wamid = `wamid.${randomUUID()}`, identity = null } = {}) =>
  service(ctx, 'select public.club_join_from_whatsapp($1, $2, $3, $4) as r', [number, code, wamid, identity]);
/** The number has written to the bot, `hoursAgo` hours ago. */
export async function identity(ctx, number, hoursAgo = 0) {
  return (await ctx.admin.query(
    `insert into public.whatsapp_identities (phone_e164, phone_hash, last_inbound_at, opted_in_at) values ($1, $2, timezone('utc', now()) - make_interval(hours => $3), timezone('utc', now())) returning id`,
    [number, randomUUID().replaceAll('-', ''), hoursAgo])).rows[0].id;
}
/** A joined member, whose number wrote in `hoursAgo` hours ago. */
export async function join(ctx, who, side, { hoursAgo = 0, number = phone() } = {}) {
  const id = await identity(ctx, number, hoursAgo);
  const { code } = await start(ctx, who, side);
  return { ...(await send(ctx, number, code, { identity: id })), identity: id, number, code };
}
export const group = (ctx, who, { id = null, side = 'import', label = 'Group', link = null, status = 'active', notes = '' } = {}) =>
  club.one(ctx, who, 'select public.admin_save_club_group($1, $2, $3, $4, $5, $6) as r', [id, side, label, link, status, notes]);
export const outbox = async (ctx, identityId) =>
  (await ctx.admin.query('select payload, status from public.whatsapp_outbox where identity_id = $1 order by created_at', [identityId])).rows;
export const notices = async (ctx, who) =>
  (await ctx.admin.query("select title, body, url from public.notifications where user_id = $1 order by created_at", [who.userId])).rows;
