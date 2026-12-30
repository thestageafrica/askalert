import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { call } from '../p13x-fixtures.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';
import { drainClient, loadDrain } from './158-buyer-delivery-drain.mjs';

/** It re-applies migration 110, which opens a function that a later one closes. */
export const ownDatabase = true;
export const title = 'Notification preferences: defaults on, one group off blocks that channel and mode only, locked messages still send, the drain and the vendor lead alert skip with pref_off';

const repo = join(import.meta.dirname, '..', '..', '..');
const migration = readFileSync(join(repo, 'supabase', 'migrations', '20261211000110_notification_preferences.sql'), 'utf8');
const source = (p) => readFileSync(join(repo, p), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const check = async (as, user, mode, channel, kind) => (await svc(as, 'select public.notification_pref_check($1, $2, $3, $4) as r', [user, mode, channel, kind])).rows[0].r;
const setPref = (as, user, mode, channel, group, on) => call(as, user, 'select public.set_notification_pref($1, $2, $3, $4) as r', [mode, channel, group, on]).then((r) => r.rows[0].r);
const newUser = async (admin) => {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p168.test`]);
  await admin.query("insert into public.profiles (id, display_name) values ($1, 'P168') on conflict (id) do nothing", [id]);
  return id;
};

async function drainWorld(admin, as, rows) {
  const w = await world(admin, as);
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
  const identityId = randomUUID();
  await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
    [identityId, `+2347${Math.floor(10000000 + Math.random() * 89999999)}`, `p168-${identityId}`, w.buyer]);
  await admin.query('update public.profiles set phone_e164 = (select phone_e164 from public.whatsapp_identities where id = $2) where id = $1', [w.buyer, identityId]);
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":0,"endHour":0}'::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer]);
  const ids = {};
  for (const [milestone, channel] of rows) {
    ids[`${milestone}:${channel}`] = (await admin.query(
      `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body)
       values ($1, $2, $3, $4, 'queued', 'Update', 'An update.') returning id`, [w.requestId, w.buyer, milestone, channel])).rows[0].id;
  }
  return { w, ids };
}
const row = async (admin, id) => (await admin.query('select status, reason from public.buyer_update_deliveries where id = $1', [id])).rows[0];

export const tests = [
  {
    name: 'defaults: with no settings saved, every channel and group is on, in both modes',
    async run({ admin, as }) {
      await admin.query(migration);
      const u = await newUser(admin);
      for (const mode of ['buyer', 'vendor']) {
        const p = (await call(as, u, 'select public.get_notification_prefs($1) as r', [mode])).rows[0].r;
        assert.deepEqual([p.email, p.whatsapp, p.push], [true, true, true]);
        for (const g of ['quotes', 'booking', 'messages', 'reminders']) {
          assert.equal(p.email_groups[g], true);
          assert.equal(p.whatsapp_groups[g], true);
        }
        for (const channel of ['email', 'whatsapp', 'push']) assert.equal((await check(as, u, mode, channel, 'first_quote')).allowed, true);
      }
    },
  },
  {
    name: 'one group off blocks only that group on that channel; the other groups and channels are untouched',
    async run({ admin, as }) {
      await admin.query(migration);
      const u = await newUser(admin);
      await setPref(as, u, 'buyer', 'email', 'quotes', false);
      assert.equal((await check(as, u, 'buyer', 'email', 'first_quote')).allowed, false);
      assert.equal((await check(as, u, 'buyer', 'email', 'booking_confirmed')).allowed, true, 'another group');
      assert.equal((await check(as, u, 'buyer', 'whatsapp', 'first_quote')).allowed, true, 'another channel');
      assert.equal((await check(as, u, 'buyer', 'push', 'first_quote')).allowed, true, 'push');
    },
  },
  {
    name: 'the same person’s vendor-mode settings do not affect buyer mode, and the other way round',
    async run({ admin, as }) {
      await admin.query(migration);
      const u = await newUser(admin);
      await setPref(as, u, 'vendor', 'whatsapp', null, false);
      await setPref(as, u, 'vendor', 'email', 'messages', false);
      assert.equal((await check(as, u, 'vendor', 'whatsapp', 'new_lead')).allowed, false);
      assert.equal((await check(as, u, 'buyer', 'whatsapp', 'first_quote')).allowed, true);
      assert.equal((await check(as, u, 'buyer', 'email', 'buyer_message')).allowed, true);
      await setPref(as, u, 'buyer', 'push', null, false);
      assert.equal((await check(as, u, 'vendor', 'push', 'new_lead')).allowed, true);
      assert.equal((await check(as, u, 'buyer', 'push', 'first_quote')).allowed, false);
    },
  },
  {
    name: 'locked messages still send with every master switch off: payment due, receipts, account and safety notices; no unsubscribe group',
    async run({ admin, as }) {
      await admin.query(migration);
      const u = await newUser(admin);
      for (const mode of ['buyer', 'vendor']) for (const channel of ['email', 'whatsapp', 'push']) await setPref(as, u, mode, channel, null, false);
      for (const kind of ['payment_due', 'payment_received', 'booking_paid', 'inspection_paid', 'account', 'claim_update', 'admin_update', 'plan_allowance', 'bank_changed', 'something_new']) {
        for (const mode of ['buyer', 'vendor']) for (const channel of ['email', 'whatsapp', 'push']) {
          const r = await check(as, u, mode, channel, kind);
          assert.deepEqual([r.allowed, r.locked], [true, true], `${kind} ${mode} ${channel}`);
        }
      }
      assert.equal((await check(as, u, 'buyer', 'email', 'first_quote')).allowed, false, 'a switchable kind is blocked');
    },
  },
  {
    name: 'a signed-in person cannot read or change another person’s settings, and the group names are checked',
    async run({ admin, as }) {
      await admin.query(migration);
      const a = await newUser(admin);
      const b = await newUser(admin);
      await setPref(as, a, 'buyer', 'email', null, false);
      assert.equal((await call(as, b, "select public.get_notification_prefs('buyer') as r")).rows[0].r.email, true);
      await assert.rejects(setPref(as, a, 'buyer', 'email', 'locked', false));
      await assert.rejects(setPref(as, a, 'nobody', 'email', null, false));
      await assert.rejects(as({ role: 'authenticated', sub: b }, (c) => c.query('select * from public.notification_channel_prefs where user_id = $1 and false', [a]).then(() => c.query('select public.service_set_notification_pref($1, $2, $3, $4, $5)', [a, 'buyer', 'email', null, false]))));
    },
  },
  {
    name: 'the real buyer drain skips a switched-off kind with pref_off, sends nothing, and still sends a locked notice',
    async run({ admin, as }) {
      await admin.query(migration);
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const { w, ids } = await drainWorld(admin, as, [
        ['booking_confirmed', 'whatsapp'], ['booking_confirmed', 'push'], ['payment_due', 'whatsapp'], ['first_quote', 'whatsapp'],
      ]);
      await setPref(as, w.buyer, 'buyer', 'whatsapp', 'booking', false);
      await setPref(as, w.buyer, 'buyer', 'push', null, false);
      const logs = [];
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), (f) => logs.push(f));
      const off = await row(admin, ids['booking_confirmed:whatsapp']);
      assert.deepEqual([off.status, off.reason], ['skipped', 'pref_off']);
      const pushOff = await row(admin, ids['booking_confirmed:push']);
      assert.deepEqual([pushOff.status, pushOff.reason], ['skipped', 'pref_off']);
      assert.notEqual((await row(admin, ids['payment_due:whatsapp'])).reason, 'pref_off', 'payment due is locked');
      assert.notEqual((await row(admin, ids['first_quote:whatsapp'])).reason, 'pref_off', 'quotes are a different group');
      assert.equal((await admin.query("select count(*)::int as n from public.whatsapp_outbox where idempotency_key = $1", [`buyer-status:booking_confirmed:${ids['booking_confirmed:whatsapp']}`])).rows[0].n, 0);
      assert.doesNotMatch(JSON.stringify(logs), /\+234|@|p168/, 'the logs hold no phone, address or name');
    },
  },
  {
    name: 'existing rules stay: an opted-out buyer is still skipped for their own reason, and nothing is switched off by default',
    async run({ admin, as }) {
      await admin.query(migration);
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const { w, ids } = await drainWorld(admin, as, [['booking_confirmed', 'whatsapp']]);
      await admin.query('update public.whatsapp_identities set opted_out_at = now() where user_id = $1', [w.buyer]);
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      const r = await row(admin, ids['booking_confirmed:whatsapp']);
      assert.equal(r.status, 'skipped');
      assert.notEqual(r.reason, 'pref_off');
    },
  },
  {
    name: 'a vendor lead alert on WhatsApp is refused with pref_off when the vendor switched Quotes and offers off, and the skip is recorded without personal data',
    async run({ admin, as }) {
      await admin.query(migration);
      const w = await world(admin, as);
      await setPref(as, w.vendor.userId, 'vendor', 'whatsapp', 'quotes', false);
      const r = (await svc(as, 'select public.request_enqueue_vendor_lead_whatsapp($1, $2, $3, $4, $5, $6, $7) as r',
        [w.leadId, w.identityId, 'lead:p168', 'Summary', null, null, 1])).rows[0].r;
      assert.deepEqual([r.ok, r.reason], [false, 'pref_off'], JSON.stringify(r));
      const skips = (await admin.query('select * from public.notification_pref_skips where user_id = $1', [w.vendor.userId])).rows;
      assert.equal(skips.length, 1);
      assert.deepEqual([skips[0].mode, skips[0].channel, skips[0].grp, skips[0].reason], ['vendor', 'whatsapp', 'quotes', 'pref_off']);
      assert.doesNotMatch(JSON.stringify(skips), /\+234|@|Summary/);
      await setPref(as, w.vendor.userId, 'vendor', 'whatsapp', 'quotes', true);
      const again = (await svc(as, 'select public.request_enqueue_vendor_lead_whatsapp($1, $2, $3, $4, $5, $6, $7) as r',
        [w.leadId, w.identityId, 'lead:p168', 'Summary', null, null, 1])).rows[0].r;
      assert.notEqual(again.reason, 'pref_off', 'switched back on, the pre-110 rules decide');
    },
  },
  {
    name: 'vendor email, booking and vendor WhatsApp alerts and push each check the preference and skip with pref_off (source)',
    async run() {
      const email = source('supabase/functions/send-vendor-status-email/index.ts');
      assert.match(email, /checkNotificationPref/); assert.match(email, /finish\('skipped', PREF_OFF\)/);
      assert.match(email, /unsubscribeFor/); assert.match(email, /headers: unsub\.headers/);
      const booking = source('supabase/functions/process-jobs/booking-deliveries.ts');
      assert.match(booking, /checkNotificationPref/); assert.match(booking, /recordPrefSkip/);
      const alerts = source('supabase/functions/process-jobs/vendor-alert-deliveries.ts');
      assert.match(alerts, /checkNotificationPref/); assert.match(alerts, /PREF_OFF/);
      const push = source('supabase/functions/send-push/index.ts');
      assert.match(push, /checkNotificationPref/); assert.match(push, /skipped: PREF_OFF/);
      assert.match(push, /icon/, 'the icon and badge from the push-asset work are kept');
      const drain = source('supabase/functions/process-jobs/buyer-deliveries.ts');
      assert.match(drain, /finish\(client, row\.id, 'skipped', PREF_OFF\)/);
      assert.match(drain, /unsubscribeUrl: unsub\?\.pageUrl/);
      const fn = source('supabase/functions/unsubscribe/index.ts');
      assert.doesNotMatch(fn, /console\.log\([^)]*(email|phone|token)/i);
      assert.match(source('supabase/config.toml'), /\[functions\.unsubscribe\]\s+verify_jwt = false/);
    },
  },
];
