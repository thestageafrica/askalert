/** Scenario 597: prospects, their contact details, invite links and the funnel report (migration 510). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createVendor, setLocked } from '../helpers.mjs';
import { addQuote, makeWorld, newBuyer } from '../p13x-fixtures.mjs';
import { row, rpc, staff } from '../p44-fixtures.mjs';

export const title = 'Prospects: contact details kept apart and deleted, invite links counted by first touch, a report with numbers only';
const phone = () => `0803${Math.floor(1000000 + Math.random() * 8999999)}`;
const add = (ctx, who, fields = {}, contact = null, own = false) =>
  rpc(ctx, who, 'select public.admin_save_prospect(null, $1::jsonb, $2::jsonb, $3) as r', [JSON.stringify({ source: 'trade_shop', category: 'ac-repair', area: 'lagos:lekki', ...fields }), contact && JSON.stringify(contact), own]);
const get = (ctx, who, id) => rpc(ctx, who, 'select public.admin_get_prospect($1) as r', [id]);
const invite = (ctx, who, source, prospect = null) => rpc(ctx, who, 'select public.admin_make_recruit_invite($1, $2) as r', [source, prospect]);
const claim = (ctx, vendor, code, at = new Date().toISOString()) => rpc(ctx, vendor, 'select public.vendor_invite_claim($1, $2) as r', [code, at]);
const approve = (ctx, v) => setLocked(ctx.admin, "update public.vendor_profiles set status = 'approved' where id = $1", [v.profileId]);
const newVendor = (ctx) => createVendor(ctx.admin, ctx.as, { status: 'draft' });

export const tests = [
  {
    name: 'Contact details need the staff member’s word, are refused in the notes, and only operations and super admin can read them',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const number = phone();
      await assert.rejects(add(ctx, ops, {}, { phone: number }), /own_contact_required/);
      await assert.rejects(add(ctx, ops, { notes: `Call ${number}` }), /notes_have_contact/);
      const { id } = await add(ctx, ops, { notes: 'Fixes split units' }, { name: 'Test Person', phone: number }, true);
      const seen = await get(ctx, ops, id);
      assert.equal(seen.contact.phone, `+234${number.slice(1)}`);
      for (const role of ['admin_support', 'admin_finance', 'admin_readonly']) {
        const who = await staff(ctx, role);
        await assert.rejects(get(ctx, who, id), /permission_denied/);
        await assert.rejects(add(ctx, who), /permission_denied/);
      }
      await assert.rejects(ctx.as({ role: 'authenticated', sub: ops.userId }, (c) => c.query('select * from public.prospect_contacts')), /permission denied/);
      const list = await rpc(ctx, ops, 'select public.admin_list_prospects() as r');
      assert.ok(!JSON.stringify(list).includes(number.slice(1)) && !JSON.stringify(list).includes('Test Person'));
      const log = (await ctx.admin.query("select payload::text as p from public.audit_log where record_id = $1", [id])).rows.map((r) => r.p).join();
      assert.ok(log.length > 0 && !log.includes(number.slice(1)) && !log.includes('Test Person') && !log.includes('split units'));
      await assert.rejects(add(ctx, ops, {}, { phone: number }, true), /already_listed/);
    },
  },
  {
    name: 'A person who said no is deleted, and the same number cannot be added again. Old contact details go by themselves',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const number = phone();
      const { id } = await add(ctx, ops, {}, { phone: number }, true);
      await rpc(ctx, ops, "select public.admin_delete_prospect($1, 'They asked us to', true) as r", [id]);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.prospects where id = $1', [id])).n, 0);
      await assert.rejects(add(ctx, ops, {}, { phone: number }, true), /said_no_before/);
      const old = await add(ctx, ops, { notes: 'Shop at the corner' }, { phone: phone() }, true);
      const fresh = await add(ctx, ops, {}, { phone: phone() }, true);
      await ctx.admin.query("update public.prospects set last_activity_at = now() - interval '366 days' where id = $1", [old.id]);
      await ctx.admin.query('select public.prospects_run()');
      const n = async (p) => (await row(ctx, 'select count(*)::int as n from public.prospect_contacts where prospect_id = $1', [p])).n;
      assert.deepEqual([await n(old.id), await n(fresh.id)], [0, 1]);
      assert.equal((await row(ctx, 'select notes from public.prospects where id = $1', [old.id])).notes, '');
    },
  },
  {
    name: 'Staff move the first four stages. Someone marked do not contact cannot be moved or invited',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const { id } = await add(ctx, ops);
      const move = (stage) => rpc(ctx, ops, 'select public.admin_set_prospect_stage($1, $2) as r', [id, stage]);
      await move('contacted');
      await assert.rejects(move('approved'), /stage_not_by_hand/);
      assert.deepEqual((await get(ctx, ops, id)).history.map((h) => h.to), ['found', 'contacted']);
      const no = await add(ctx, ops, { do_not_contact: true });
      await assert.rejects(rpc(ctx, ops, "select public.admin_set_prospect_stage($1, 'contacted') as r", [no.id]), /do_not_contact/);
      await assert.rejects(invite(ctx, ops, 'trade_shop', no.id), /do_not_contact/);
    },
  },
  {
    name: 'The first link wins, the vendor moves the stages, and approval never waits for this',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const { id } = await add(ctx, ops);
      const one = await invite(ctx, ops, 'trade_shop', id);
      const two = await invite(ctx, ops, 'paid_ad');
      const v = await newVendor(ctx);
      assert.deepEqual(await claim(ctx, v, one.code), { ok: true, kept: false });
      assert.deepEqual(await claim(ctx, v, two.code), { ok: true, kept: true });
      assert.equal((await get(ctx, ops, id)).stage, 'signed_up');
      await approve(ctx, v);
      assert.equal((await get(ctx, ops, id)).stage, 'approved');
      // Someone else who opens the same link has a row of their own.
      const w = await newVendor(ctx);
      await claim(ctx, w, one.code);
      const mine = await row(ctx, 'select id, source_key from public.prospects where vendor_profile_id = $1', [w.profileId]);
      assert.ok(mine.id !== id && mine.source_key === 'trade_shop');
      // A link that is too old, unknown, stopped, or opened after the details were sent does not count.
      const late = await newVendor(ctx);
      assert.equal((await claim(ctx, late, two.code, new Date(Date.now() - 61 * 864e5).toISOString())).reason, 'too_old');
      assert.equal((await claim(ctx, late, 'ZZZZZZZZZZ')).reason, 'unknown');
      await rpc(ctx, ops, "select public.admin_revoke_recruit_invite($1, 'Campaign ended') as r", [two.id]);
      assert.equal((await claim(ctx, late, two.code)).reason, 'unknown');
      await setLocked(ctx.admin, 'update public.vendor_profiles set submitted_at = now() where id = $1', [late.profileId]);
      assert.equal((await claim(ctx, late, one.code)).reason, 'too_late');
    },
  },
  {
    name: 'An approved vendor can invite three colleagues once the switch is on, and cannot use their own link',
    async run(ctx) {
      const v = await newVendor(ctx);
      const mine = () => rpc(ctx, v, 'select public.my_vendor_invites() as r');
      const cat = (await row(ctx, 'select category_slugs[1] as c from public.vendor_profiles where id = $1', [v.profileId])).c ?? 'ac-repair';
      await setLocked(ctx.admin, 'update public.vendor_profiles set category_slugs = $2 where id = $1', [v.profileId, [cat]]);
      const make = () => rpc(ctx, v, 'select public.vendor_nominate($1) as r', [cat]);
      await assert.rejects(make(), /vendor_not_approved/);
      await approve(ctx, v);
      assert.equal((await mine()).open, false);
      await assert.rejects(make(), /not_open/);
      await ctx.admin.query("update public.feature_switches set enabled = true where key = 'vendor_nominations_enabled'");
      try {
        const made = [await make(), await make(), await make()];
        await assert.rejects(make(), /limit_reached/);
        assert.equal((await claim(ctx, v, made[0].code)).ok, false);
        const friend = await newVendor(ctx);
        await claim(ctx, friend, made[0].code);
        assert.deepEqual((await mine()).invites.map((i) => i.joined), [true, false, false]);
        assert.ok(!JSON.stringify(await mine()).includes(friend.profileId));
      } finally {
        await ctx.admin.query("update public.feature_switches set enabled = false where key = 'vendor_nominations_enabled'");
      }
    },
  },
  {
    name: 'The report counts stages by source and by place, moves on the first quote, and holds no person',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const source = `t_${randomUUID().slice(0, 6)}`;
      await ctx.admin.query('insert into public.recruit_sources (key, label) values ($1, $1)', [source]);
      const link = await invite(ctx, ops, source);
      const w = await makeWorld(ctx);
      const { vendor } = await addQuote(ctx, w, { type: 'fixed', amount: 4500000 });
      await ctx.admin.query('insert into public.recruit_touches (user_id, invite_id, touched_at) values ($1, $2, now())', [vendor.userId, link.id]);
      await ctx.admin.query("insert into public.prospects (source_key, stage, vendor_profile_id) values ($1, 'approved', $2)", [source, vendor.profileId]);
      await add(ctx, ops, { source }, { name: 'Hidden Name', phone: phone() }, true);
      await ctx.admin.query('select public.prospects_run()');
      const support = await staff(ctx, 'admin_support');
      const report = await rpc(ctx, support, "select public.admin_supply_report('source') as r");
      const mine = report.rows.find((r) => r.group === source);
      assert.deepEqual([mine.reached, mine.active_30], [[2, 1, 1, 1, 1, 1, 1, 0], 1]);
      const place = await rpc(ctx, support, "select public.admin_supply_report('place') as r");
      assert.ok(place.rows.length > 0 && !/Hidden Name|\+234|PR-/.test(JSON.stringify([report, place])));
      const buyer = await newBuyer(ctx.admin);
      await assert.rejects(rpc(ctx, buyer, "select public.admin_supply_report('source') as r"), /permission_denied/);
    },
  },
];
