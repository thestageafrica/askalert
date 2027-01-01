/** Scenario 641: the public website settings, the floating WhatsApp button and the newsletter list (migration 555). */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { rpc } from '../p44-fixtures.mjs';

export const title = 'Website settings: staff save checked fields with an audit row, visitors see only filled ones, the newsletter needs a confirmed address and a ready switch';

const anon = (ctx, sql, args = []) => ctx.as({ role: 'anon' }, async (c) => (await c.query(sql, args)).rows[0]?.r);
const service = (ctx, sql, args = []) => ctx.as({ role: 'service_role' }, async (c) => (await c.query(sql, args)).rows[0]?.r);
const save = (ctx, who, p) => rpc(ctx, who, 'select public.admin_save_website_settings($1::jsonb) as r', [JSON.stringify(p)]);
const turn = (ctx, who, key, on) => rpc(ctx, who, 'select public.admin_set_feature_switch($1, $2, $3) as r', [key, on, 'scenario 641']);
const hash = (text) => createHash('sha256').update(text).digest('hex');
const BLANK = { rc_number: '', whatsapp: '', support_email: '', phone: '', office_address: '', opening_hours: '', reply_time: '', instagram: '', x: '', facebook: '', linkedin: '', tiktok: '', youtube: '', fab_hide: [] };

export async function setup(ctx) {
  return { boss: await createAdmin(ctx.admin, 'admin_super'), ops: await createAdmin(ctx.admin, 'admin_operations'), reader: await createAdmin(ctx.admin, 'admin_readonly') };
}

/** Puts the row, the switches and the list back, so the shared database is as it was. */
async function reset(ctx, boss) {
  await ctx.admin.query("update public.feature_switches set enabled = false where key in ('newsletter_enabled', 'floating_whatsapp_enabled')");
  await save(ctx, boss, BLANK);
  await ctx.admin.query("update public.app_settings set value = 'null'::jsonb where key = 'newsletter_mail_check'");
  await ctx.admin.query("delete from public.newsletter_subscribers where email like '%@scenario641.test'");
}

export const tests = [
  {
    name: 'new switches start off, the Contact banner switch starts on, and a visitor sees no empty field and no button while it is off',
    async run(ctx) {
      const { rows } = await ctx.admin.query("select key, enabled from public.feature_switches where key in ('floating_whatsapp_enabled', 'install_prompt_enabled', 'newsletter_enabled', 'buyer_banner_art', 'contact_draft_banner') order by key");
      assert.deepEqual(rows.map((r) => [r.key, r.enabled]), [['buyer_banner_art', false], ['contact_draft_banner', true], ['floating_whatsapp_enabled', false], ['install_prompt_enabled', false], ['newsletter_enabled', false]]);
      const pub = await anon(ctx, 'select public.public_website() as r');
      assert.deepEqual(pub.contact, { legal_name: 'AskAlert Technologies Limited' });
      assert.equal(pub.fab, null);
      assert.deepEqual([pub.newsletter, pub.install_prompt, pub.draft_banner, pub.split_max_start], [false, false, true, 100]);
    },
  },
  {
    name: 'only super and operations admins save; numbers become international, bad links and unknown fields are refused, and each save writes one audit row',
    async run({ boss, ops, reader, ...ctx }) {
      try {
        await assert.rejects(save(ctx, reader, { phone: '08026047303' }), /permission_denied/);
        await assert.rejects(anon(ctx, "select public.admin_save_website_settings('{}'::jsonb) as r"), /permission denied/);
        await assert.rejects(anon(ctx, 'select public.admin_website_settings() as r'), /permission denied/);
        await assert.rejects(save(ctx, boss, { colour: 'red' }), /setting_unknown/);
        await assert.rejects(save(ctx, boss, { instagram: 'http://instagram.com/askalert' }), /check constraint/);
        await assert.rejects(save(ctx, boss, { facebook: 'javascript:alert(1)' }), /check constraint/);
        await assert.rejects(save(ctx, boss, { phone: '12345' }), /phone_invalid/);
        await assert.rejects(save(ctx, boss, { support_email: 'not an email' }), /check constraint/);
        await assert.rejects(save(ctx, boss, { fab_delay: 21 }), /check constraint/);
        await assert.rejects(save(ctx, boss, { fab_hide: ['https://evil.test'] }), /invalid_value/);
        const before = Number((await ctx.admin.query("select count(*) as n from public.audit_log where action = 'website_settings_changed'")).rows[0].n);
        const done = await save(ctx, ops, { whatsapp: '0802 604 7303', phone: '+44 20 7946 0000', support_email: 'Hello@AskAlert.com', rc_number: 'rc 1234567', instagram: 'https://instagram.com/askalert', office_address: '  1 Admiralty   Way, Lekki  ', fab_delay: 5, fab_hide: ['/plans'] });
        assert.deepEqual(done.fields, ['fab_delay', 'fab_hide', 'instagram', 'office_address', 'phone', 'rc_number', 'support_email', 'whatsapp']);
        assert.deepEqual(await save(ctx, ops, { whatsapp: '+2348026047303' }), { ok: true, changed: false });
        const rows = (await ctx.admin.query("select actor, payload from public.audit_log where action = 'website_settings_changed' order by created_at desc limit 5")).rows;
        assert.equal(Number((await ctx.admin.query("select count(*) as n from public.audit_log where action = 'website_settings_changed'")).rows[0].n), before + 1);
        assert.equal(rows[0].actor, ops.userId);
        assert.ok(!JSON.stringify(rows[0].payload).includes('7303'), 'the audit row names fields, not values');
        const pub = await anon(ctx, 'select public.public_website() as r');
        assert.deepEqual(pub.contact, { legal_name: 'AskAlert Technologies Limited', whatsapp: '+2348026047303', phone: '+442079460000', support_email: 'hello@askalert.com', rc_number: 'RC1234567', instagram: 'https://instagram.com/askalert', office_address: '1 Admiralty Way, Lekki' });
        await turn(ctx, boss, 'floating_whatsapp_enabled', true);
        assert.deepEqual((await anon(ctx, 'select public.public_website() as r')).fab, { text: 'Ask on WhatsApp', message: 'Hi AskAlert, I need help.', side: 'right', delay: 5, motion: true, hide: ['/plans'] });
      } finally {
        await reset(ctx, boss);
      }
    },
  },
  {
    name: 'the newsletter switch needs an office address and a fresh mail check, and then an address is pending until its link is used',
    async run({ boss, reader, ...ctx }) {
      try {
        await assert.rejects(turn(ctx, boss, 'newsletter_enabled', true), /newsletter_needs_address/);
        await save(ctx, boss, { office_address: '1 Admiralty Way, Lekki, Lagos' });
        await assert.rejects(turn(ctx, boss, 'newsletter_enabled', true), /newsletter_needs_check/);
        await assert.rejects(rpc(ctx, boss, "select public.service_newsletter_mail_checked(true, '{}') as r"), /permission denied/);
        await service(ctx, "select public.service_newsletter_mail_checked(false, array['UNSUBSCRIBE_SECRET']) as r");
        await assert.rejects(turn(ctx, boss, 'newsletter_enabled', true), /newsletter_mail_missing/);
        const secret = randomUUID();
        await assert.rejects(service(ctx, "select public.service_newsletter_subscribe('a@scenario641.test', 'footer', $1) as r", [hash(secret)]), /newsletter_off/);
        await service(ctx, "select public.service_newsletter_mail_checked(true, '{}') as r");
        await turn(ctx, boss, 'newsletter_enabled', true);
        for (const fn of ['service_newsletter_subscribe($1, $2, $3)']) {
          await assert.rejects(anon(ctx, `select public.${fn} as r`, ['a@scenario641.test', 'footer', hash(secret)]), /permission denied/);
        }
        await assert.rejects(service(ctx, "select public.service_newsletter_subscribe('no', 'footer', $1) as r", [hash(secret)]), /email_invalid/);
        const first = await service(ctx, "select public.service_newsletter_subscribe(' A@Scenario641.test ', 'app_launch', $1) as r", [hash(secret)]);
        assert.deepEqual([first.status, first.send], ['pending', true]);
        const again = await service(ctx, "select public.service_newsletter_subscribe('a@scenario641.test', 'footer', $1) as r", [hash('other')]);
        assert.deepEqual([again.id, again.send], [first.id, false], 'one email every 10 minutes at most');
        assert.deepEqual(await service(ctx, 'select public.service_newsletter_confirm($1, $2) as r', [first.id, hash('wrong')]), { ok: false, code: 'not_found' });
        assert.deepEqual(await service(ctx, 'select public.service_newsletter_confirm($1, $2) as r', [first.id, hash(secret)]), { ok: true, code: 'confirmed' });
        const list = await rpc(ctx, reader, "select public.admin_newsletter_subscribers('scenario641', null, 50, 0, false) as r");
        assert.deepEqual(list.rows.map((r) => [r.email, r.source, r.status]), [['a@scenario641.test', 'app_launch', 'confirmed']]);
        assert.equal((await ctx.admin.query("select count(*) as n from public.audit_log where action = 'newsletter_list_read' and actor = $1", [reader.userId])).rows[0].n, '1');
        await assert.rejects(ctx.as({ role: 'authenticated', sub: randomUUID() }, (c) => c.query('select public.admin_newsletter_subscribers() as r')), /permission_denied/);
        const direct = await ctx.as({ role: 'authenticated', sub: randomUUID() }, async (c) => (await c.query('select count(*) as n from public.newsletter_subscribers')).rows[0].n);
        assert.equal(direct, '0', 'a person who is not staff reads no row');
        await service(ctx, 'select public.service_newsletter_unsubscribe($1) as r', [first.id]);
        assert.equal((await ctx.admin.query('select status from public.newsletter_subscribers where id = $1', [first.id])).rows[0].status, 'unsubscribed');
        await assert.rejects(save(ctx, boss, { office_address: 'x'.repeat(301) }), /check constraint/);
      } finally {
        await reset(ctx, boss);
      }
    },
  },
];
