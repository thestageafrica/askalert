import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Admin: the Buyer and Vendor cards, and notices of the same kind as one line';

const signedIn = (sub) => ({ role: 'authenticated', sub, aal: 'aal2' });
const rpc = async (ctx, who, q, v) => (await ctx.as(who, (c) => c.query(`select ${q} as r`, v))).rows[0].r;
const cards = (ctx, who, id) => rpc(ctx, who, 'public.admin_person_cards($1)', [id]);

export const setup = async ({ admin }) => {
  const staff = {};
  for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) staff[role] = signedIn((await createAdmin(admin, role)).userId);
  return { staff };
};

export const tests = [
  {
    name: 'the membership ID is there only while the person is in the club, and migration 522 rolls back and applies again',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      const club = async () => (await cards(ctx, ctx.staff.admin_support, id)).buyer.club_code;
      assert.equal(await club(), null);
      await ctx.admin.query("insert into public.club_members (user_id, side) values ($1, 'import')", [id]);
      assert.match(await club(), /^IVY-/);
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000522_person_cards_membership_id${end}`, import.meta.url), 'utf8');
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal(await club(), undefined);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.match(await club(), /^IVY-/);
      await ctx.admin.query('delete from public.club_members where user_id = $1', [id]);
      assert.equal(await club(), null);
    },
  },
  {
    name: 'the shape of the reported account: a buyer with two WhatsApp numbers and an application that was never sent',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      for (const used of [1, 0]) await ctx.admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, free_requests_used) values ($1, $2, $3, $4)', [`+23470${Math.floor(10000000 + Math.random() * 89999999)}`, randomUUID(), id, used]);
      await ctx.admin.query("insert into public.vendor_profiles (user_id, display_name, business_name, category_slugs) values ($1, 'Test copy', 'Test copy works', array['ac-repair-and-servicing'])", [id]);
      for (const mode of ['buyer', 'vendor']) assert.equal((await rpc(ctx, ctx.staff.admin_support, 'public.get_plan_state_for_user($1, $2)', [id, mode])).usage.whatsappFreeAsks, 1);
      const { buyer, vendor } = await cards(ctx, ctx.staff.admin_support, id);
      assert.match(buyer.user_code, /^AK-/);
      assert.match(buyer.old_code, /^BY-/);
      assert.deepEqual([buyer.plan, buyer.requests, buyer.bookings, buyer.disputes, buyer.suspended, buyer.blocked_in_chat, buyer.photo_url], [null, 0, 0, 0, false, 0, null]);
      assert.deepEqual([vendor.name, vendor.status, vendor.submitted, vendor.documents, vendor.payout_last4, vendor.categories.length], ['Test copy works', 'draft', false, 'none', null, 1]);
      assert.deepEqual(vendor.steps.filter((s) => s.done).map((s) => s.key), ['services']);
    },
  },
  {
    name: 'no vendor application, an unknown person, and only an approved photo',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      const who = ctx.staff.admin_operations;
      assert.equal((await cards(ctx, who, id)).vendor, null);
      assert.equal(await cards(ctx, who, randomUUID()), null);
      await ctx.admin.query("insert into public.profile_avatars (user_id, mode, storage_path, status, approved_url) values ($1, 'buyer', 'a/one', 'needs_review', 'https://x.test/waiting.jpg')", [id]);
      assert.equal((await cards(ctx, who, id)).buyer.photo_url, null);
      await ctx.admin.query("update public.profile_avatars set status = 'approved', approved_url = 'https://x.test/ok.jpg' where user_id = $1", [id]);
      assert.equal((await cards(ctx, who, id)).buyer.photo_url, 'https://x.test/ok.jpg');
    },
  },
  {
    name: 'a paid plan, a suspended vendor and documents: valid, expiring, expired; the newest copy decides',
    async run(ctx) {
      const made = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const who = ctx.staff.admin_support;
      const vendorId = (await ctx.admin.query('select id from public.vendor_profiles where user_id = $1', [made.userId])).rows[0].id;
      await ctx.admin.query('delete from public.vendor_documents where vendor_profile_id = $1', [vendorId]);
      const paper = (days, age) => ctx.admin.query(`insert into public.vendor_documents (vendor_profile_id, owner_user_id, kind, file_name, mime, bytes, storage_path, status, expires_at, created_at)
        select $1, $2::uuid, (enum_range(null::public.vendor_document_kind))[1], 'x', 'image/png', 1, $2::text || '/licence/' || gen_random_uuid() || '.png', 'clean', timezone('utc', now()) + make_interval(days => $3), timezone('utc', now()) - make_interval(days => $4)`, [vendorId, made.userId, days, age]);
      const state = async () => (await cards(ctx, who, made.userId)).vendor.documents;
      await paper(-1, 9);
      assert.equal(await state(), 'expired');
      await paper(10, 5);
      assert.equal(await state(), 'expiring');
      await paper(200, 1);
      assert.equal(await state(), 'valid');
      assert.equal((await cards(ctx, ctx.staff.admin_readonly, made.userId)).vendor.documents, null);
      await ctx.admin.query(`insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
        select $1, 'plan_vendor_pro', max(version), 'vendor', timezone('utc', now()), timezone('utc', now()) + interval '30 days', 'active' from public.plan_versions where plan_id = 'plan_vendor_pro'`, [made.userId]);
      await ctx.admin.query("update public.user_roles set status = 'suspended' where user_id = $1 and role = 'vendor'", [made.userId]);
      const { vendor, buyer } = await cards(ctx, who, made.userId);
      assert.ok(vendor.plan.name && vendor.plan.ends_at);
      assert.equal(buyer.plan, null);
      const role = (await ctx.admin.query("select 1 from public.user_roles where user_id = $1 and role = 'vendor'", [made.userId])).rowCount;
      assert.equal(vendor.suspended, role > 0);
    },
  },
  {
    name: 'closed to finance, buyers and visitors; no phone and no email in it; the look is recorded',
    async run(ctx) {
      const id = await newBuyer(ctx.admin);
      await assert.rejects(cards(ctx, ctx.staff.admin_finance, id), /permission_denied/);
      await assert.rejects(cards(ctx, signedIn(id), id), /permission_denied/);
      await assert.rejects(cards(ctx, { role: 'anon' }, id), /permission denied/);
      assert.doesNotMatch(JSON.stringify(await cards(ctx, ctx.staff.admin_readonly, id)), /@|\+234/);
      assert.equal((await ctx.admin.query("select 1 from public.audit_log where action = 'staff_read' and table_name = 'person_cards' and record_id = $1", [id])).rowCount, 1);
    },
  },
  {
    name: 'notices: one line for each kind with the newest and a number; one kind or everything can be marked as read, for that person only',
    async run(ctx) {
      const [me, other] = [ctx.staff.admin_super, ctx.staff.admin_operations];
      await rpc(ctx, me, 'public.admin_mark_all_notifications_read()');
      const say = (title, severity = 'info') => ctx.admin.query("select public.notify_admins('system', $1, 'Open it.', p_severity => $2, p_audience => 'all')", [title, severity]);
      for (const n of [1, 2, 3]) await say(`Photo ${n} needs a check`, n === 1 ? 'critical' : 'info');
      await say('A bank account needs a check', 'warn');
      const groups = () => rpc(ctx, me, 'public.admin_notice_groups()');
      const photo = (await groups()).find((g) => g.kind.includes('photo'));
      assert.deepEqual([(await groups()).length, photo.count, photo.severity], [2, 3, 'critical']);
      const list = await rpc(ctx, me, 'public.admin_list_notifications()');
      assert.deepEqual([list.unread, list.groups.length], [4, 2]);
      assert.equal(await rpc(ctx, me, 'public.admin_mark_notice_kind_read($1)', [photo.kind]), 3);
      assert.deepEqual((await groups()).map((g) => g.count), [1]);
      assert.ok((await rpc(ctx, other, 'public.admin_notice_groups()')).some((g) => g.kind === photo.kind));
      await rpc(ctx, me, 'public.admin_mark_all_notifications_read()');
      assert.deepEqual(await groups(), []);
      await assert.rejects(rpc(ctx, signedIn(await newBuyer(ctx.admin)), 'public.admin_notice_groups()'), /not_admin/);
    },
  },
];
