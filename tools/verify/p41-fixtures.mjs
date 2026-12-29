/** Shared by scenarios 508 to 510 and 512: chats where one person blocks or reports the other. */
import assert from 'node:assert/strict';
import { createAdmin, run } from './helpers.mjs';
import { relayChat } from './p40-fixtures.mjs';

/** A staff member after the second sign-in step. */
export const asStaff = (ctx, who, sql, params = []) => ctx.as({ role: 'authenticated', sub: who.userId, aal: 'aal2' }, (c) => c.query(sql, params));
export const one = async (promise) => (await promise).rows[0].r;

export async function chat(ctx) {
  const c = await relayChat(ctx);
  c.vendorUser = c.vendor.userId;
  c.as = (side, sql, params = []) => run(ctx.as, { userId: side === 'buyer' ? c.buyerUser : c.vendorUser }, sql, params);
  c.block = (side, on = true) => one(c.as(side, 'select public.chat_block_set($1, $2) as r', [c.conversationId, on]));
  c.state = async (side) => (await one(c.as(side, 'select public.chat_talk_state($1) as r', [c.conversationId]))).state;
  c.say = async (side, body) => {
    await ctx.admin.query('delete from public.usage_events');
    return one(c.as(side, "select public.conversation_send($1, $2, 'in_app', null) as r", [c.conversationId, body]));
  };
  c.report = (side, category = 'other', note = 'Something is wrong here') =>
    one(c.as(side, 'select public.conversation_report_abuse($1, $2, null, $3) as r', [c.conversationId, note, category]));
  return c;
}

/** Everything that could reach one person because of a chat: messages in the chat, notices in the app, WhatsApp rows. */
export async function reached(ctx, c, side) {
  const user = side === 'buyer' ? c.buyerUser : c.vendorUser;
  const n = async (sql, p) => (await ctx.admin.query(sql, p)).rows[0].n;
  return {
    messages: await n("select count(*)::int as n from public.messages where conversation_id = $1 and sender_role in ('buyer', 'vendor')", [c.conversationId]),
    notices: await n('select count(*)::int as n from public.notifications where user_id = $1', [user]),
    whatsapp: await n("select count(*)::int as n from public.whatsapp_outbox where identity_id = $1 and status <> 'skipped'", [c[`${side}Phone`]]),
  };
}

export const refused = (promise, code) => assert.rejects(promise, new RegExp(code));
