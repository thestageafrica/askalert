import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'Chat media: server functions are closed to apps, voice notes go after 30 days, and the migrations roll back and go on again';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const SERVER = ['record_chat_media_check', 'record_request_photo_check', 'whatsapp_media_check', 'whatsapp_media_store'];
const INTERNAL = ['chat_media_deliver', 'chat_media_refuse', 'chat_media_set_transcript', 'chat_media_tell_sender', 'chat_media_template', 'chat_media_quote',
  'chat_message_units', 'chat_photo_allowance', 'chat_photos_this_month', 'chat_photos_today', 'chat_side_user', 'plan_shown_limits',
  'request_photo_decide', 'request_photo_open', 'request_photo_queue_check', 'request_photo_tell_buyer', 'request_photo_viewer', 'photo_review_reason', 'chat_media_mine'];
const APPS = ['admin_media_decide', 'admin_media_queue', 'admin_open_media_original', 'can_view_request_photo', 'my_chat_media_cost', 'request_photos'];
const FILES_IN_ORDER = ['403_chat_media_weights', '404_chat_media_store', '405_chat_media_whatsapp', '406_request_photos_checked', '407_photos_before_payment',
  '434_whatsapp_quiet_hold_and_undelivered', '435_whatsapp_links_and_promises', '436_chat_block_and_report',
  '442_vendor_portfolio', '443_vendor_cards', '444_staged_payout',
  // Newer ones built on these: 480 has a trigger on a table of 436, 499 and 506 follow the templates of 435, 504 has a trigger
  // on a column of 406, 508 adds to 404 and 405, 527 and 530 change the Health rows of 434 and 499, and 531 the messages of 405.
  '480_blocked_people_no_leads', '498_two_part_payment', '499_whatsapp_live_templates', '504_live_notices_and_media_review',
  '506_live_template_sync_time', '508_photo_relay_whatsapp',
  '527_health_page_and_failure_notices', '530_calmer_jobs_and_retention', '531_whatsapp_template_final_wording'];

export const tests = [
  {
    name: 'who may call what',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select p.proname as name, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as app
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1)`, [[...SERVER, ...INTERNAL, ...APPS]]);
      assert.equal(rows.length, SERVER.length + INTERNAL.length + APPS.length);
      for (const r of rows) assert.deepEqual([r.name, r.anon, r.app], [r.name, false, APPS.includes(r.name)]);
      const table = (await admin.query("select relrowsecurity as rls from pg_class where oid = 'public.staff_media_opens'::regclass")).rows[0];
      assert.equal(table.rls, true);
      assert.equal((await admin.query("select has_table_privilege('authenticated', 'public.staff_media_opens', 'select') as r")).rows[0].r, false);
    },
  },
  {
    name: 'a voice note older than the file period is cleared, its words stay; a photo waits for its own switch',
    async run(c) {
      const voice = await c.fromPhone('vendor', FILES.ogg(3), { mime: 'audio/ogg' });
      const photo = await c.fromPhone('vendor', FILES.jpg());
      await c.check(voice.row.id, { heard: 'see you soon' });
      await c.admin.query("update public.chat_attachments set created_at = now() - interval '31 days' where conversation_id = $1", [c.conversationId]);
      const due = (await c.admin.query('select id from public.service_chat_photos_to_purge(200)')).rows.map((r) => r.id);
      assert.deepEqual([due.includes(voice.row.id), due.includes(photo.row.id)], [true, false]);
      const kept = (await c.admin.query('select body from public.messages where id = $1', [voice.row.message_id])).rows[0].body;
      assert.match(kept, /see you soon/);
    },
  },
  {
    name: 'all of them come off and go on again',
    async run(c) {
      const file = (name, down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/20261211000${name}${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');
      // Newer settings (Plug Track, match by hand, the editable limits) use the units 'choice' and 'months', which the rollback of 407 refuses. They step aside for this check.
      await c.admin.query("create temp table later_choices as select * from public.price_settings where unit in ('choice', 'months')");
      await c.admin.query("delete from public.price_settings where unit in ('choice', 'months')");
      for (const name of [...FILES_IN_ORDER].reverse()) await c.admin.query(file(name, true));
      const left = (await c.admin.query("select proname from pg_proc where pronamespace = 'public'::regnamespace and proname = any($1)", [[...SERVER, ...INTERNAL, ...APPS]])).rows;
      assert.deepEqual(left, []);
      for (const name of FILES_IN_ORDER) await c.admin.query(file(name, false));
      await c.admin.query("alter table public.price_settings drop constraint price_settings_unit_check, add constraint price_settings_unit_check check (unit in ('naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days', 'months', 'choice'))");
      await c.admin.query('insert into public.price_settings select * from later_choices on conflict (key) do nothing');
      await c.photoRule(2, 0);
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      assert.equal(await c.check(row.id), 'clean');
    },
  },
];
