import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { call } from '../p13x-fixtures.mjs';
import { createAdmin } from '../helpers.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';
import { drainClient, loadDrain } from './158-buyer-delivery-drain.mjs';

export const title = 'Global switches: staged wording (default off, super admin only, audited, public boolean only) and quiet hours per channel (independent, off releases held notices, exemptions and person hours kept)';

const repo = join(import.meta.dirname, '..', '..', '..');
const source = (p) => readFileSync(join(repo, p), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const anon = (as, sql, params = []) => as({ role: 'anon' }, (c) => c.query(sql, params));
const CHANNELS = ['whatsapp', 'push', 'email'];
const nowQuiet = () => {
  const h = (new Date().getUTCHours() + 1) % 24; // Lagos
  return { startHour: h, endHour: (h + 1) % 24 };
};
const notQuiet = () => {
  const h = (new Date().getUTCHours() + 1) % 24;
  return { startHour: (h + 3) % 24, endHour: (h + 5) % 24 };
};

async function reset(admin) {
  await admin.query("insert into public.app_settings (key, value) values ('staged_wording_enabled', 'false'::jsonb), ('quiet_hours_whatsapp', 'true'::jsonb), ('quiet_hours_push', 'true'::jsonb), ('quiet_hours_email', 'true'::jsonb) on conflict (key) do update set value = excluded.value");
  await admin.query('begin; set local session_replication_role = replica; delete from public.global_switch_audit; commit;');
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query("delete from public.vendor_status_emails where last_note = 'quiet_hours'");
  const mod = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/global-switches.ts')).href);
  mod.resetGlobalSwitchesCache();
}
const guarded = (tests) => tests.map((t) => ({ ...t, run: async (ctx) => { try { await reset(ctx.admin); return await t.run(ctx); } finally { await reset(ctx.admin); } } }));
const setStaged = (as, userId, on) => call(as, userId, 'select public.set_staged_wording($1)', [on]);
const setQuiet = (as, userId, channel, on) => call(as, userId, 'select public.set_quiet_hours_switch($1, $2) as r', [channel, on]).then((r) => r.rows[0].r);
const flag = async (as) => (await anon(as, 'select public.public_staged_wording_enabled() as r')).rows[0].r;
const auditRows = async (admin) => (await admin.query('select * from public.global_switch_audit order by changed_at')).rows;

async function whatsappBuyer(admin, w, quiet) {
  await admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
  const identityId = randomUUID();
  await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
    [identityId, `+2347${Math.floor(10000000 + Math.random() * 89999999)}`, `p170-${identityId}`, w.buyer]);
  await admin.query('update public.profiles set phone_e164 = (select phone_e164 from public.whatsapp_identities where id = $2) where id = $1', [w.buyer, identityId]);
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, $2::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer, JSON.stringify(quiet)]);
}
async function queueRows(admin, w, kind = 'vendor_offer', channels = CHANNELS) {
  const ids = {};
  for (const channel of channels) {
    ids[channel] = (await admin.query(
      `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body, payload)
       values ($1, $2, $3, $4, 'queued', 'Update', 'An update.', '{"vendorProfileId":"00000000-0000-4000-8000-000000000001"}'::jsonb) returning id`,
      [w.requestId, w.buyer, kind, channel])).rows[0].id;
  }
  return ids;
}
const rowState = async (admin, id) => (await admin.query('select status, reason, not_before from public.buyer_update_deliveries where id = $1', [id])).rows[0];
const isHeld = (s) => s.status === 'queued' && s.reason === 'quiet_hours';
const resetRows = (admin, ids) => admin.query("update public.buyer_update_deliveries set status = 'queued', reason = null, not_before = null, claimed_at = null where id = any($1::uuid[])", [Object.values(ids)]);
async function prepared(admin, as, quiet) {
  const w = await world(admin, as);
  await admin.query('delete from public.buyer_update_deliveries');
  // request_events is append-only; moving events back in time (so the buyer has not just acted) needs the replica role.
  await admin.query(`begin; set local session_replication_role = replica; update public.request_events set created_at = now() - interval '2 hours' where request_id = '${w.requestId}'; commit;`);
  await whatsappBuyer(admin, w, quiet);
  return w;
}
async function resetCache() {
  const mod = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/global-switches.ts')).href);
  mod.resetGlobalSwitchesCache();
}

export const tests = guarded([
  {
    name: 'defaults: staged wording is off, every quiet hours switch is on, and the public function answers with a boolean and nothing else',
    async run({ admin, as }) {
      assert.equal(await flag(as), false);
      const g = (await svc(as, 'select public.global_switches_get() as r')).rows[0].r;
      assert.deepEqual(g, { staged_wording: false, quiet_hours_whatsapp: true, quiet_hours_push: true, quiet_hours_email: true, push_events_enabled: true });
      const fn = (await admin.query("select format_type(prorettype, null) as t, proretset from pg_proc where proname = 'public_staged_wording_enabled' and pronamespace = 'public'::regnamespace")).rows[0];
      assert.deepEqual([fn.t, fn.proretset], ['boolean', false]);
      assert.equal(typeof (await anon(as, 'select public.public_staged_wording_enabled() as r')).rows[0].r, 'boolean');
      // The service-only read is not open to the public.
      await assert.rejects(() => anon(as, 'select public.global_switches_get()'), /permission denied|not_authorised/);
      // A missing row means the defaults, not an error.
      await admin.query("delete from public.app_settings where key in ('staged_wording_enabled', 'quiet_hours_push')");
      assert.equal(await flag(as), false);
      assert.equal((await svc(as, 'select public.global_switches_get() as r')).rows[0].r.quiet_hours_push, true);
    },
  },
  {
    name: 'a super admin can set the staged wording; the public function follows; one audit row says who, which key, old value, new value and when',
    async run({ admin, as }) {
      const sup = await createAdmin(admin, 'admin_super');
      await setStaged(as, sup.userId, true);
      assert.equal(await flag(as), true);
      let rows = await auditRows(admin);
      assert.equal(rows.length, 1);
      assert.deepEqual([rows[0].actor, rows[0].key, rows[0].old_value, rows[0].new_value], [sup.userId, 'staged_wording_enabled', false, true]);
      assert.ok(Math.abs(Date.now() - new Date(rows[0].changed_at).getTime()) < 60_000);
      assert.deepEqual(Object.keys(rows[0]).sort(), ['actor', 'changed_at', 'id', 'key', 'new_value', 'old_value'], 'nothing else is kept');
      await setStaged(as, sup.userId, true);
      assert.equal((await auditRows(admin)).length, 1, 'setting the same value again adds no row');
      await setStaged(as, sup.userId, false);
      assert.equal(await flag(as), false);
      rows = await auditRows(admin);
      assert.deepEqual([rows[1].old_value, rows[1].new_value], [true, false]);
      await assert.rejects(() => admin.query("update public.global_switch_audit set new_value = true"), /append only/);
      await assert.rejects(() => admin.query('delete from public.global_switch_audit'), /append only/);
      const status = (await call(as, sup.userId, 'select public.admin_global_switch_status() as r')).rows[0].r;
      const staged = status.find((s) => s.key === 'staged_wording_enabled');
      assert.equal(staged.enabled, false);
      assert.ok(staged.changed_at && staged.changed_by, 'last changed by and when');
    },
  },
  {
    name: 'every other role is refused on the server, for both setters, and nothing changes or is audited',
    async run({ admin, as }) {
      const others = [];
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) others.push((await createAdmin(admin, role)).userId);
      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [buyer, `${buyer}@p170.test`]);
      others.push(buyer);
      for (const id of others) {
        await assert.rejects(() => setStaged(as, id, true), /not_authorised/);
        await assert.rejects(() => setQuiet(as, id, 'whatsapp', false), /not_authorised/);
      }
      await assert.rejects(() => anon(as, 'select public.set_staged_wording(true)'), /permission denied/);
      await assert.rejects(() => anon(as, "select public.set_quiet_hours_switch('push', false)"), /permission denied/);
      assert.equal(await flag(as), false);
      assert.equal((await svc(as, 'select public.global_switches_get() as r')).rows[0].r.quiet_hours_whatsapp, true);
      assert.equal((await auditRows(admin)).length, 0);
      // A read-only admin may read the status (the card shows it) but not change it.
      const ro = (await createAdmin(admin, 'admin_readonly')).userId;
      assert.equal((await call(as, ro, 'select public.admin_global_switch_status() as r')).rows[0].r.length, 5);
      await assert.rejects(() => call(as, buyer, 'select public.admin_global_switch_status()'), /not_authorised/);
    },
  },
  {
    name: 'direct table writes are blocked for everyone but the two setters, even for a super admin',
    async run({ admin, as }) {
      const sup = (await createAdmin(admin, 'admin_super')).userId;
      for (const sql of [
        "update public.app_settings set value = 'true'::jsonb where key = 'staged_wording_enabled'",
        "insert into public.app_settings (key, value) values ('quiet_hours_email', 'false'::jsonb) on conflict (key) do update set value = excluded.value",
        "delete from public.app_settings where key = 'quiet_hours_push'",
        "insert into public.global_switch_audit (actor, key, new_value) values (gen_random_uuid(), 'x', true)",
        "select public.global_switch_write('staged_wording_enabled', true)",
      ]) {
        await assert.rejects(() => call(as, sup, sql), /permission denied|row-level security/, sql);
        await assert.rejects(() => anon(as, sql), /permission denied|row-level security/, sql);
      }
      assert.equal(await flag(as), false);
    },
  },
  {
    name: 'each quiet hours channel is independent: only the channel switched off is sent; the other two stay held',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const sup = (await createAdmin(admin, 'admin_super')).userId;
      const w = await prepared(admin, as, nowQuiet());
      const ids = await queueRows(admin, w);
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      for (const c of CHANNELS) assert.ok(isHeld(await rowState(admin, ids[c])), `${c} is held while its switch is on`);
      for (const off of CHANNELS) {
        await resetRows(admin, ids);
        await setQuiet(as, sup, off, false);
        await resetCache();
        await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
        for (const c of CHANNELS) {
          const s = await rowState(admin, ids[c]);
          assert.equal(isHeld(s), c !== off, `${off} off: ${c} is ${JSON.stringify(s)}`);
        }
        await setQuiet(as, sup, off, true);
        await resetCache();
      }
      assert.equal((await auditRows(admin)).length, 6, 'each switch change is audited');
    },
  },
  {
    name: 'turning a channel off releases the notices already held on it (the other channel keeps waiting), and the next drain sends them',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const sup = (await createAdmin(admin, 'admin_super')).userId;
      const w = await prepared(admin, as, nowQuiet());
      const ids = await queueRows(admin, w, 'vendor_offer', ['whatsapp', 'push']);
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      const before = await rowState(admin, ids.whatsapp);
      assert.ok(isHeld(before) && new Date(before.not_before).getTime() > Date.now() + 10 * 60_000, 'held until the quiet hours end');
      const released = await setQuiet(as, sup, 'whatsapp', false);
      assert.ok(released >= 1, `released ${released}`);
      const after = await rowState(admin, ids.whatsapp);
      const wait = new Date(after.not_before).getTime() - Date.now();
      assert.ok(wait > 0 && wait <= 95_000, `due within 90 seconds, not hours: ${wait}`);
      const push = await rowState(admin, ids.push);
      assert.ok(isHeld(push) && new Date(push.not_before).getTime() > Date.now() + 10 * 60_000, 'push keeps waiting');
      // 90 seconds later, with the cache expired: the drain takes it instead of holding it again.
      await admin.query("update public.buyer_update_deliveries set not_before = now() - interval '1 minute' where id = $1", [ids.whatsapp]);
      await resetCache();
      const result = await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      assert.equal(result.claimed, 1);
      assert.notEqual((await rowState(admin, ids.whatsapp)).reason, 'quiet_hours');
      assert.ok(isHeld(await rowState(admin, ids.push)));
    },
  },
  {
    name: 'turning email off also releases a vendor email that is waiting for quiet hours to end',
    async run({ admin, as }) {
      const sup = (await createAdmin(admin, 'admin_super')).userId;
      const vendor = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [vendor, `${vendor}@p170.test`]);
      const n = (await admin.query("insert into public.notifications (user_id, event_type, title, body, url) values ($1, 'vendor_status', 'T', 'B', '/app/') returning id", [vendor])).rows[0].id;
      await admin.query("delete from public.vendor_status_emails where notification_id = $1", [n]);
      const e = (await admin.query(
        "insert into public.vendor_status_emails (notification_id, user_id, kind, status, last_note, not_before) values ($1, $2, 'approved', 'pending', 'quiet_hours', now() + interval '5 hours') returning id", [n, vendor])).rows[0].id;
      await setQuiet(as, sup, 'whatsapp', false);
      const untouched = (await admin.query('select not_before from public.vendor_status_emails where id = $1', [e])).rows[0];
      assert.ok(new Date(untouched.not_before).getTime() > Date.now() + 4 * 3600_000, 'a WhatsApp switch does not move an email');
      const released = await setQuiet(as, sup, 'email', false);
      assert.ok(released >= 1);
      const row = (await admin.query('select not_before from public.vendor_status_emails where id = $1', [e])).rows[0];
      const wait = new Date(row.not_before).getTime() - Date.now();
      assert.ok(wait > 0 && wait <= 95_000, `due within 90 seconds: ${wait}`);
      await admin.query('delete from public.vendor_status_emails where id = $1', [e]);
    },
  },
  {
    name: 'with the switch on, the exemptions still send during quiet hours, and each person’s own hours are still honoured',
    async run({ admin, as }) {
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const w = await prepared(admin, as, nowQuiet());
      const ids = {};
      for (const kind of ['payment_due', 'booking_confirmed', 'check_in_code']) Object.assign(ids, { [kind]: (await queueRows(admin, w, kind, ['whatsapp']))['whatsapp'] });
      const held = (await queueRows(admin, w, 'vendor_offer', ['whatsapp'])).whatsapp;
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      for (const kind of Object.keys(ids)) assert.notEqual((await rowState(admin, ids[kind])).reason, 'quiet_hours', `${kind} is sent`);
      assert.ok(isHeld(await rowState(admin, held)), 'an ordinary notice is held');
      // This person's own quiet hours end before now: nothing is held for them, with the switch on.
      await whatsappBuyer(admin, w, notQuiet());
      await resetRows(admin, { held });
      await resetCache();
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      assert.notEqual((await rowState(admin, held)).reason, 'quiet_hours', 'their hours do not include now');
    },
  },
  {
    name: 'person quiet hours for the booking WhatsApp sender: the saved hours, or 21:00 to 07:00 by default; service role only',
    async run({ admin, as }) {
      const u = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [u, `${u}@p170.test`]);
      assert.deepEqual((await svc(as, 'select public.notification_person_quiet_hours($1) as r', [u])).rows[0].r, { startHour: 21, endHour: 7 });
      await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":22,"endHour":5}'::jsonb) on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [u]);
      assert.deepEqual((await svc(as, 'select public.notification_person_quiet_hours($1) as r', [u])).rows[0].r, { startHour: 22, endHour: 5 });
      await admin.query(`update public.notification_preferences set quiet_hours = '{"startHour":"x","endHour":99}'::jsonb where user_id = $1`, [u]);
      assert.deepEqual((await svc(as, 'select public.notification_person_quiet_hours($1) as r', [u])).rows[0].r, { startHour: 21, endHour: 7 });
      await assert.rejects(() => anon(as, 'select public.notification_person_quiet_hours($1)', [u]), /permission denied/);
      await assert.rejects(() => call(as, u, 'select public.notification_person_quiet_hours($1)', [u]), /permission denied/);
    },
  },
  {
    name: 'every sender asks the one shared gate; the booking WhatsApp fixed hours are gone; the Edge functions read the switches at send time',
    async run() {
      const buyer = source('supabase/functions/process-jobs/buyer-deliveries.ts');
      const booking = source('supabase/functions/process-jobs/booking-deliveries.ts');
      const vendorEmail = source('supabase/functions/send-vendor-status-email/index.ts');
      for (const [name, text] of [['buyer drain', buyer], ['booking WhatsApp', booking], ['vendor email', vendorEmail]]) {
        assert.match(text, /isHeldByQuietHours/, `${name} uses the shared gate`);
        assert.match(text, /loadGlobalSwitches/, `${name} reads the switches at send time`);
        assert.doesNotMatch(text, /isInQuietHours/, `${name} has no hours of its own`);
      }
      assert.doesNotMatch(booking, /startHour:\s*21/, 'the fixed 21:00 to 07:00 is gone');
      assert.match(booking, /notification_person_quiet_hours/);
      // Every held path in the buyer drain (WhatsApp, push, email) goes through the one function.
      assert.equal((buyer.match(/heldByQuietHours\(row\)/g) ?? []).length, 3);
      // The staged wording reaches the buyer email footer and both vendor email renders.
      assert.match(buyer, /staged: row\.switches\?\.stagedWording === true/);
      assert.equal((vendorEmail.match(/staged: switches\?\.stagedWording === true/g) ?? []).length, 2);
      // Bundles carry the gate.
      for (const f of ['supabase/functions/process-jobs/whatsapp-outbound-bundle.js', 'supabase/functions/send-vendor-status-email/delivery-bundle.js']) assert.match(source(f), /isHeldByQuietHours/, f);
      // The two senders that never hold: a safety alert to a vendor, and send-push (the drain holds a buyer push before calling it).
      assert.doesNotMatch(source('supabase/functions/send-push/index.ts'), /quiet/i);
      assert.doesNotMatch(source('supabase/functions/process-jobs/vendor-alert-deliveries.ts'), /isHeldByQuietHours|holdMinutes/);
      // The shared loader keeps the answer for 60 seconds.
      assert.match(source('supabase/functions/_shared/global-switches.ts'), /GLOBAL_SWITCHES_TTL_MS = 60_000/);
    },
  },
]);
