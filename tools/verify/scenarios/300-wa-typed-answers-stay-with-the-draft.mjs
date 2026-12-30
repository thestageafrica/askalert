import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { msgs, pair, phone, say } from './150-whatsapp-active-chat.mjs';

export const title = 'A typed answer stays with the request draft; a vendor gets it only on purpose; the Cancel button';

const body = (ph) => ph.out().map((o) => o.payload.body).join(' | ');
const buttons = (ph) => ph.out().flatMap((o) => o.payload.buttons ?? []);
const relayWamid = async (admin, identityId, wamid) =>
  admin.query("update public.whatsapp_outbox set provider_wamid = $2 where identity_id = $1 and idempotency_key like 'relay:%'", [identityId, wamid]);

export const tests = [
  {
    name: '1. a quantity question and an open vendor chat: a typed 20 answers the draft, nothing reaches the vendor',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, { ...p.buyerSide, draft: true, planOpen: true });
      await say(admin, as, p.conversationId, 'vendor', 'Are you still looking?');
      const before = (await msgs(admin, p.conversationId)).length;
      await buyer.tap('type:apartment');
      await buyer.tap('service:ac-servicing');
      await buyer.tap('services:done');
      await buyer.text('20');
      assert.equal((await msgs(admin, p.conversationId)).length, before, body(buyer));
      assert.deepEqual(buyer.session().draft.items.map((i) => i.quantity), [20]);
      assert.equal(buyer.session().step, 'date');
    },
  },
  {
    name: '2. a reply to a vendor message goes to that vendor even with a question open; a reply to our question stays with the draft',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, { ...p.buyerSide, draft: true });
      await say(admin, as, p.conversationId, 'vendor', 'Friday?');
      await relayWamid(admin, p.buyerSide.identityId, `wamid.v.${p.conversationId}`);
      assert.match(await buyer.text('Friday works', `wamid.v.${p.conversationId}`), /^Sen(t|ding) to .+ for .+/);
      assert.equal((await msgs(admin, p.conversationId)).at(-1).body, 'Friday works');
      const before = (await msgs(admin, p.conversationId)).length;
      await buyer.text('no idea', 'wamid.our.own.question');
      assert.equal((await msgs(admin, p.conversationId)).length, before);
    },
  },
  {
    name: '3. two open vendor chats, no question, no reply context: it asks which, and sends only after the pick',
    async run({ admin, as }) {
      const first = await pair(admin, as);
      const second = await pair(admin, as, first.vendorSide);
      // Both chats belong to the first buyer.
      const buyerId = first.buyerSide.identityId;
      await admin.query('update public.requests set buyer_id = $2, whatsapp_identity_id = $3 where id = $1', [second.requestId, first.buyer, buyerId]).catch(async () => {
        await admin.query('update public.requests set whatsapp_identity_id = $2 where id = $1', [second.requestId, buyerId]);
      });
      await admin.query("update public.conversation_participants set user_id = $2, whatsapp_identity_id = $3 where conversation_id = $1 and role = 'buyer'", [second.conversationId, first.buyer, buyerId]);
      const buyer = await phone(admin, as, first.buyerSide);
      await say(admin, as, first.conversationId, 'vendor', 'From the first');
      await say(admin, as, second.conversationId, 'vendor', 'From the second');
      // Two hours apart: the old rule would have guessed the newest.
      await admin.query("update public.whatsapp_outbox set created_at = now() - interval '2 hours' where identity_id = $1 and payload->>'conversationId' = $2", [buyerId, first.conversationId]);
      const count = async () => (await msgs(admin, first.conversationId)).length + (await msgs(admin, second.conversationId)).length;
      const before = await count();
      assert.match(await buyer.text('See you tomorrow'), /^Which chat is this for\?/);
      assert.equal(await count(), before);
      await buyer.tap(`relay:pick:${first.conversationId}`);
      assert.equal((await msgs(admin, first.conversationId)).at(-1).body, 'See you tomorrow');
      // The pick is for that message only.
      assert.match(await buyer.text('And one more thing'), /^Which chat is this for\?/);
    },
  },
  {
    name: '4. an answer that cannot be read is asked again and never falls through to a vendor',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, { ...p.buyerSide, draft: true, planOpen: true });
      await say(admin, as, p.conversationId, 'vendor', 'Hello');
      const before = (await msgs(admin, p.conversationId)).length;
      await buyer.tap('type:apartment');
      await buyer.tap('service:ac-servicing');
      await buyer.tap('services:done');
      for (const bad of ['1-10', 'a few', '-3']) {
        assert.match(await buyer.text(bad), /Please send a number, for example 3\./, bad);
        assert.equal(buyer.session().step, 'details');
      }
      assert.equal((await msgs(admin, p.conversationId)).length, before);
    },
  },
  {
    name: '5. a question left too long offers to continue; the text goes nowhere; Continue asks it again',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, { ...p.buyerSide, draft: true, planOpen: true });
      await say(admin, as, p.conversationId, 'vendor', 'Hello');
      const before = (await msgs(admin, p.conversationId)).length;
      buyer.state.draftAgeHours = 3;
      assert.match(await buyer.text('20'), /^Continue your request\?/);
      assert.deepEqual(buttons(buyer).map((b) => b.title), ['Continue', 'Start over', 'Cancel']);
      assert.equal((await msgs(admin, p.conversationId)).length, before);
      const resume = buttons(buyer)[0].id;
      await buyer.tap(resume);
      assert.equal(buyer.session().awaitingResumeChoice, false);
      // The same button tapped again is stale: it shows the current question, and nothing is sent.
      assert.match(await buyer.tap(resume), /expired/);
      assert.equal((await msgs(admin, p.conversationId)).length, before);
    },
  },
  {
    name: '6. the confirmation names the vendor and request and can be cancelled while nothing has left',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, p.buyerSide);
      await say(admin, as, p.conversationId, 'vendor', 'Hello');
      assert.match(await buyer.text('Wrong person'), /^Sen(t|ding) to .+ for .+/);
      const [cancel] = buttons(buyer);
      assert.equal(cancel.title, 'Not for them? Cancel');
      assert.match(await buyer.tap(cancel.id), /^Cancelled, nothing was sent/);
      assert.ok(!(await msgs(admin, p.conversationId)).some((m) => m.body === 'Wrong person'));
      const id = cancel.id.split(':')[2];
      assert.equal((await admin.query('select status from public.whatsapp_outbox where idempotency_key = $1', [`relay:${id}`])).rows[0].status, 'skipped');
      assert.match(await buyer.tap(cancel.id), /already cancelled/);
    },
  },
  {
    name: '7. Cancel says so honestly once it has left, been read, or 2 minutes have passed; a stranger cancels nothing',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, p.buyerSide);
      const vendor = await phone(admin, as, p.vendorSide);
      await say(admin, as, p.conversationId, 'vendor', 'Hello');
      const send = async (text) => { await buyer.text(text); return buttons(buyer)[0].id; };
      const sent = await send('one');
      await admin.query("update public.whatsapp_outbox set status = 'sent' where idempotency_key = $1", [`relay:${sent.split(':')[2]}`]);
      assert.match(await buyer.tap(sent), /already went to them/);
      const read = await send('two');
      await admin.query('update public.messages set read_at = now() where id = $1', [read.split(':')[2]]);
      assert.match(await buyer.tap(read), /already been delivered/);
      const late = await send('three');
      await admin.query("update public.messages set created_at = now() - interval '3 minutes' where id = $1", [late.split(':')[2]]);
      assert.match(await buyer.tap(late), /2 minutes to cancel have passed/);
      const mine = await send('four');
      assert.match(await vendor.tap(mine), /could not find a message/);
      assert.match(await buyer.tap(`relay:cancel:${randomUUID()}`), /could not find a message/);
      assert.deepEqual((await msgs(admin, p.conversationId)).slice(1).map((m) => m.body), ['one', 'two', 'three', 'four']);
    },
  },
  {
    name: '8. the new functions are for the server only',
    async run({ admin }) {
      for (const fn of ['whatsapp_relay_cancel(uuid, uuid)', 'whatsapp_relay_inbound(uuid, text, text, uuid)']) {
        const r = (await admin.query(`select has_function_privilege('anon', 'public.${fn}', 'execute') as a, has_function_privilege('authenticated', 'public.${fn}', 'execute') as u, has_function_privilege('service_role', 'public.${fn}', 'execute') as s`)).rows[0];
        assert.deepEqual(r, { a: false, u: false, s: true }, fn);
      }
    },
  },
  {
    name: '9. migration 240 rolls back and applies again',
    async run({ admin }) {
      const read = (dir, file) => readFileSync(new URL(`../../../supabase/${dir}/${file}`, import.meta.url), 'utf8');
      const has = async () => (await admin.query("select to_regprocedure('public.whatsapp_relay_cancel(uuid, uuid)') is not null as h")).rows[0].h;
      await admin.query(read('rollbacks', '20261211000240_whatsapp_typed_replies.down.sql'));
      assert.equal(await has(), false);
      await admin.query(read('migrations', '20261211000240_whatsapp_typed_replies.sql'));
      assert.equal(await has(), true);
    },
  },
];
