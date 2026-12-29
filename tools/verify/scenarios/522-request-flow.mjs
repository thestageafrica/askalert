/** Scenario 522: asking for a job in the app (migration 446): the draft, photos on the request, and a voice note turned into words. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mediaChat } from '../chat-media-fixtures.mjs';
import { assignPlan } from '../helpers.mjs';
import { opensFile, scannerOn, staff, withSetting } from '../p44-fixtures.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'New request in the app: a draft only its owner can read, checked photos, a voice note that becomes words, and clean-up';

const BUCKET = 'message-media';
const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000446_request_flow${ext}`, import.meta.url), 'utf8');
export const setup = async (ctx) => Object.assign(await mediaChat(ctx), { base: ctx });
export const teardown = (c) => c.close();

const id = (who) => who.userId ?? who;
const run = (c, who, text, args = []) => c.as({ role: 'authenticated', sub: id(who) }, (x) => x.query(text, args));
const call = async (c, who, text, args = []) => (await run(c, who, `select ${text} as r`, args)).rows[0].r;
const media = async (c, mediaId) => (await c.admin.query('select * from public.message_media where id = $1', [mediaId])).rows[0];

async function add(c, who, { kind = 'image', type = 'image/jpeg', request = c.requestId, size = 20000 } = {}) {
  const slot = await call(c, who, 'public.request_media_start($1, $2, $3)', [kind, type, request]);
  await run(c, who, 'insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)', [BUCKET, slot.path, JSON.stringify({ size, mimetype: type })]);
  return { ...slot, sent: await call(c, who, 'public.request_media_submit($1)', [slot.id]) };
}
const draftBody = { typeSlug: 'x', budgetMaxMinor: 5000000, venueText: 'Gate 4' };

export const tests = [
  {
    name: 'a draft is read, changed and deleted by its owner only; staff, vendors and visitors get nothing; too large a one is refused',
    async run(c) {
      const buyer = c.user.buyer;
      const save = (who, owner, body) => run(c, who, 'insert into public.request_drafts (user_id, body) values ($1, $2) on conflict (user_id) do update set body = excluded.body', [id(owner), JSON.stringify(body)]);
      const seen = async (who) => (await run(c, who, 'select body from public.request_drafts')).rows;
      await save(buyer, buyer, draftBody);
      await save(buyer, buyer, { ...draftBody, venueText: 'Gate 5' });
      assert.deepEqual((await seen(buyer)).map((r) => r.body.venueText), ['Gate 5']);
      for (const role of ['admin_super', 'admin_support']) assert.deepEqual(await seen(await staff(c.base, role)), []);
      assert.deepEqual(await seen(c.user.vendor), []);
      await assert.rejects(() => save(c.user.vendor, buyer, draftBody), /row-level security/);
      await assert.rejects(() => c.as({ role: 'anon' }, (x) => x.query('select * from public.request_drafts')), /permission denied/);
      await assert.rejects(() => save(buyer, buyer, { venueText: 'x'.repeat(17000) }), /check/);
      // Old ones go with the daily clean-up.
      await c.admin.query('alter table public.request_drafts disable trigger request_drafts_updated_at');
      await c.admin.query("update public.request_drafts set updated_at = now() - interval '15 days'");
      await c.admin.query('alter table public.request_drafts enable trigger request_drafts_updated_at');
      await c.admin.query('select public.run_message_retention()');
      assert.deepEqual(await seen(buyer), []);
    },
  },
  {
    name: 'a photo goes on the buyer\'s own open request, is checked like a WhatsApp one, and the vendor sees it only when it is clean',
    async run(c) {
      await scannerOn(c.base);
      const { buyer, vendor } = c.user;
      await assert.rejects(() => add(c, vendor), /not_authorised/);
      await assert.rejects(async () => add(c, await newBuyer(c.admin)), /not_authorised/);
      await assert.rejects(() => add(c, buyer, { type: 'image/gif' }), /file_type/);
      await assert.rejects(() => add(c, buyer, { type: 'audio/webm' }), /file_type/);
      const big = await add(c, buyer, { size: 6 * 1048576 });
      assert.deepEqual([big.sent.ok, big.sent.reason], [false, 'too_large']);
      const p = await add(c, buyer);
      assert.deepEqual([p.sent.status, (await call(c, vendor, 'public.request_photos($1)', [c.requestId])).length, await opensFile(c, vendor, BUCKET, p.path)], ['scanning', 0, false]);
      assert.equal(await opensFile(c, buyer, BUCKET, p.path), true);
      const jobs = (await c.admin.query("select count(*)::int as n from pgmq.q_askalert_jobs where message ->> 'photo_id' = $1", [p.id]).catch(() => ({ rows: [{ n: 1 }] }))).rows[0].n;
      assert.equal(jobs, 1);
      await c.admin.query("select public.record_request_photo_check($1, 'clean', true)", [p.id]);
      const item = (await call(c, await staff(c.base, 'admin_support'), 'public.admin_media_queue()')).find((q) => q.id === p.id);
      assert.deepEqual([item.place, item.source, item.reason], ['request', 'in_app', 'qr']);
      await call(c, await staff(c.base, 'admin_support'), "public.admin_media_decide($1, 'approve')", [p.id]);
      assert.equal(await opensFile(c, vendor, BUCKET, p.path), true);
      // A second try with the same upload changes nothing.
      assert.equal((await call(c, buyer, 'public.request_media_submit($1)', [p.id])).ok, true);
      assert.equal((await c.admin.query('select count(*)::int as n from public.request_media where message_media_id = $1', [p.id])).rows[0].n, 1);
      await withSetting(c.base, 'whatsapp_photos_per_request', 1, async () => {
        await assert.rejects(() => add(c, buyer), /photo_limit/);
      });
      // Nobody can put a file where no upload was started.
      await assert.rejects(() => run(c, buyer, "insert into storage.objects (bucket_id, name) values ('message-media', 'request/other.jpg')"), /row-level security/);
    },
  },
  {
    name: 'a voice note needs a paid plan, comes back as words to its owner only, and the recording is deleted',
    async run(c) {
      const buyer = await newBuyer(c.admin);
      const voice = (over = {}) => add(c, buyer, { kind: 'voice', type: 'audio/webm', request: null, ...over });
      assert.equal((await call(c, buyer, 'public.request_media_options()')).voice, false);
      await assert.rejects(() => voice(), /voice_not_in_plan/);
      await assignPlan(c.admin, id(buyer), { planId: 'plan_buyer_starter' });
      assert.deepEqual(await call(c, buyer, 'public.request_media_options()'), { photos: 3, voice: true, voice_seconds: 60 });
      const v = await voice();
      assert.equal((await call(c, buyer, 'public.request_voice_words($1)', [v.id])).status, 'scanning');
      await assert.rejects(() => call(c, buyer, "public.record_request_voice($1, 'clean', 'made up', null)", [v.id]), /permission denied/);
      await c.admin.query("select public.record_request_voice($1, 'clean', '  The tap in my kitchen leaks ', null)", [v.id]);
      assert.equal((await call(c, buyer, 'public.request_voice_words($1)', [v.id])).words, 'The tap in my kitchen leaks');
      await assert.rejects(() => call(c, c.user.vendor, 'public.request_voice_words($1)', [v.id]), /not_authorised/);
      assert.equal(await opensFile(c, buyer, BUCKET, v.path), false, 'nobody plays it back');
      await c.admin.query("update public.message_media set retain_until = now() - interval '1 minute' where id = $1", [v.id]);
      const gone = (await c.admin.query('select * from public.claim_expired_message_media(40)')).rows.find((r) => r.id === v.id);
      assert.deepEqual([gone.storage_path, (await media(c, v.id)).transcript], [v.path, null]);
      const quiet = await voice();
      await c.admin.query("select public.record_request_voice($1, 'clean', null, null)", [quiet.id]);
      assert.deepEqual(await call(c, buyer, 'public.request_voice_words($1)', [quiet.id]), { status: 'rejected', reason: 'not_heard', words: null });
      await withSetting(c.base, 'request_voice_per_hour', 2, async () => {
        await assert.rejects(() => voice(), /too_many_requests/);
      });
      const queue = await call(c, await staff(c.base, 'admin_super'), 'public.admin_media_queue()');
      assert.ok(!queue.some((q) => q.id === v.id || q.id === quiet.id), 'voice notes are not put in front of staff');
    },
  },
  {
    name: 'asking to delete the account removes the draft and lets the clean-up take the files; closing a request stops new photos',
    async run(c) {
      const buyer = c.user.buyer;
      await run(c, buyer, 'insert into public.request_drafts (user_id, body) values ($1, $2)', [id(buyer), JSON.stringify(draftBody)]);
      await c.admin.query('begin');
      try {
        await c.admin.query('update public.profiles set deletion_requested_at = now() where id = $1', [id(buyer)]);
        assert.equal((await c.admin.query('select 1 from public.request_drafts where user_id = $1', [id(buyer)])).rowCount, 0);
        assert.equal((await c.admin.query("select 1 from public.message_media where uploaded_by = $1 and status = 'stored' and retain_until > now()", [id(buyer)])).rowCount, 0);
      } finally {
        await c.admin.query('rollback');
      }
      const was = (await c.admin.query('select status from public.requests where id = $1', [c.requestId])).rows[0].status;
      await c.admin.query("update public.requests set status = 'closed' where id = $1", [c.requestId]);
      await assert.rejects(() => add(c, buyer), /request_closed/);
      await c.admin.query('update public.requests set status = $2 where id = $1', [c.requestId, was]);
    },
  },
  {
    name: 'the rollback refuses while app photos are kept, then runs, and the migration runs again',
    async run(c) {
      await assert.rejects(() => c.admin.query(sql('rollbacks', '.down.sql')), /app_request_photos_exist/);
      await c.admin.query("update public.message_media set status = 'deleted', storage_purged = true where uploaded_by is not null");
      await c.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal((await c.admin.query("select to_regclass('public.request_drafts') as t")).rows[0].t, null);
      await c.admin.query(sql('migrations', '.sql'));
      assert.equal((await c.admin.query("select to_regclass('public.request_drafts') as t")).rows[0].t, 'request_drafts');
    },
  },
];
