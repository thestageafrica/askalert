/** Scenario 577: what sends a friend to staff review, what review pauses, and what staff can decide. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { row, rpc, staff as createAdmin, withSetting } from '../p44-fixtures.mjs';
import { activeFriend, attach, brief, check, clearedFriend, pastWarranty, person, placed, plugOff, plugOn, referralOf, referrer, refresh, rewards, service, verify, workingFriend } from '../p45-fixtures.mjs';

export const title = 'Plug Track: abuse controls and review';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };

const reviews = async (ctx, who) =>
  (await ctx.admin.query('select w.* from public.plug_reviews w join public.plug_referrals r on r.id = w.referral_id where r.invitee_user_id = $1 order by w.reason_code', [who.userId])).rows;
const reasons = async (ctx, who) => (await reviews(ctx, who)).map((w) => w.reason_code);
const vendorRow = async (ctx, who, extra = {}) => {
  // The profile guard lets only our own functions save a checked identity.
  await ctx.admin.query("select set_config('askalert.vendor_internal', 'on', false)");
  const { rows } = await ctx.admin.query(
    `insert into public.vendor_profiles (user_id, display_name, legal_name, home_address, date_of_birth, nin_last4, id_number_kind, identity_check_status)
     values ($1, 'Plug Vendor', $2, $3, $4, $5, 'nin', $6) returning id`,
    [who.userId, extra.name ?? `Name ${who.userId}`, extra.address ?? '', extra.dob ?? null, extra.nin ?? null, extra.check ?? 'self_declared']);
  await ctx.admin.query("select set_config('askalert.vendor_internal', '', false)");
  return rows[0].id;
};
const bank = (ctx, vendorId, last4, name) =>
  ctx.admin.query("insert into public.vendor_bank_accounts (vendor_profile_id, bank_code, bank_name, account_name, account_last4, name_match) values ($1, '058', 'Bank', $2, $3, 'match')", [vendorId, name, last4]);
const decide = (ctx, staff, id, yes, note = 'Looked at both accounts') => rpc(ctx, staff, 'select public.admin_plug_review($1, $2, $3) as r', [id, yes, note]);
const old = (ctx, who) => ctx.admin.query("update public.plug_referrals set joined_at = joined_at - interval '10 days' where invitee_user_id = $1", [who.userId]);

export const tests = [
  {
    name: 'nobody refers themselves, two people cannot refer each other, and an identity counts once',
    async run(ctx) {
      const a = await referrer(ctx);
      assert.equal(await attach(ctx, a, a.code), 'invalid');
      const b = await person(ctx);
      assert.equal(await attach(ctx, b, a.code), 'applied');
      await verify(ctx, b);
      const code = (await rpc(ctx, b, "select public.my_plug_code('buyer') as r")).code;
      assert.equal(await attach(ctx, a, code, 'LATE_ENTRY'), 'invalid');
      // The number b used comes back on a fresh account.
      const number = (await row(ctx, 'select phone_e164 as n from public.verified_phones where user_id = $1', [b.userId])).n;
      await ctx.admin.query('update public.verified_phones set released_at = now() where user_id = $1', [b.userId]);
      await ctx.admin.query('update public.profiles set phone_e164 = null, phone_verified_at = null where id = $1', [b.userId]);
      const again = await person(ctx);
      await verify(ctx, again, number);
      assert.equal(await attach(ctx, again, a.code), 'not_new');
    },
  },
  {
    name: 'a code that was replaced no longer works, and one person has a daily limit',
    async run(ctx) {
      const a = await referrer(ctx);
      const next = (await rpc(ctx, a, "select public.plug_regenerate_code('buyer') as r")).code;
      assert.equal(await attach(ctx, await person(ctx), a.code), 'invalid');
      await withSetting(ctx, 'plug_referrals_day', 2, async () => {
        assert.equal(await attach(ctx, await person(ctx), next), 'applied');
        assert.equal(await attach(ctx, await person(ctx), next), 'applied');
        assert.equal(await attach(ctx, await person(ctx), next), 'limit');
      });
    },
  },
  {
    name: 'the same bank account sends a friend to review; only a reason word and a count are kept',
    async run(ctx) {
      const a = await referrer(ctx);
      await bank(ctx, await vendorRow(ctx, a), '4321', 'ADA PLUG');
      const same = await placed(ctx, a, 'VERIFIED');
      await bank(ctx, await vendorRow(ctx, same), '4321', 'Ada  Plug');
      const other = await placed(ctx, a, 'VERIFIED');
      await bank(ctx, await vendorRow(ctx, other), '4321', 'Someone Else');
      await check(ctx, same);
      await check(ctx, same);
      await check(ctx, other);
      assert.deepEqual((await reviews(ctx, same)).map((w) => [w.reason_code, w.evidence, w.status]), [['same_bank_account', { shared: 1 }, 'OPEN']]);
      assert.deepEqual([(await referralOf(ctx, same)).review_flag, (await referralOf(ctx, same)).review_reason_code], [true, 'same_bank_account']);
      assert.deepEqual(await reasons(ctx, other), []);
    },
  },
  {
    name: 'the same address, checked identity or card does too; an area name or an unchecked identity does not',
    async run(ctx) {
      const a = await referrer(ctx);
      await vendorRow(ctx, a, { address: '12 Admiralty Way, Lekki Phase 1', dob: '1990-01-02', nin: '1234', check: 'matched' });
      const f = await placed(ctx, a, 'VERIFIED');
      await vendorRow(ctx, f, { address: '12, admiralty way lekki phase 1', dob: '1990-01-02', nin: '1234', check: 'matched' });
      await check(ctx, f);
      assert.deepEqual(await reasons(ctx, f), ['same_address', 'same_identity']);
      const b = await referrer(ctx);
      await vendorRow(ctx, b, { address: 'Lekki Phase', dob: '1991-01-02', nin: '1234' });
      const g = await placed(ctx, b, 'VERIFIED');
      await vendorRow(ctx, g, { address: 'Lekki Phase', dob: '1991-01-02', nin: '1234' });
      await check(ctx, g);
      assert.deepEqual(await reasons(ctx, g), []);

      const c = await referrer(ctx);
      const mark = randomBytes(32).toString('hex');
      const note = async (who, on = true) => {
        const ref = `plug-card-${randomBytes(6).toString('hex')}`;
        await ctx.admin.query("insert into public.payments (buyer_user_id, purpose, amount_minor, status, paid_at, tx_ref) values ($1, 'credit_topup', 100000, 'paid', now(), $2)", [who.userId, ref]);
        if (!on) await plugOff(ctx);
        await service(ctx, 'select public.plug_note_card($1, $2) as r', [ref, mark]);
        if (!on) await plugOn(ctx);
      };
      const h = await placed(ctx, c, 'VERIFIED');
      await note(c);
      await note(h, false);
      await check(ctx, h);
      assert.deepEqual(await reasons(ctx, h), [], 'nothing is kept while Plug is off');
      await note(h);
      await check(ctx, h);
      assert.deepEqual(await reasons(ctx, h), ['same_card']);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.plug_card_marks where mark = $1', [mark])).n, 0, 'the mark is hashed again');
      await assert.rejects(ctx.as({ role: 'authenticated', sub: c.userId }, (x) => x.query("select public.plug_note_card('x', 'y')")), /permission denied/);
    },
  },
  {
    name: 'a ring of three goes to review, every member of it',
    async run(ctx) {
      const a = await referrer(ctx);
      const b = await person(ctx);
      await attach(ctx, b, a.code);
      await verify(ctx, b);
      const c = await person(ctx);
      await attach(ctx, c, (await rpc(ctx, b, "select public.my_plug_code('buyer') as r")).code);
      await verify(ctx, c);
      await check(ctx, c);
      assert.deepEqual(await reasons(ctx, c), []);
      assert.equal(await attach(ctx, a, (await rpc(ctx, c, "select public.my_plug_code('buyer') as r")).code, 'LATE_ENTRY'), 'applied');
      for (const who of [a, b, c]) {
        await check(ctx, who);
        assert.deepEqual((await reviews(ctx, who)).map((w) => [w.reason_code, w.evidence]), [['ring', { people: 3 }]]);
      }
    },
  },
  {
    name: 'many friends in a short time go to review, all of them; the same number spread out does not',
    async run(ctx) {
      await withSetting(ctx, 'plug_burst_count', 3, async () => {
        const a = await referrer(ctx);
        const quick = [await placed(ctx, a, 'JOINED'), await placed(ctx, a, 'JOINED'), await placed(ctx, a, 'JOINED')];
        for (const f of quick) {
          await check(ctx, f);
          assert.deepEqual((await reviews(ctx, f)).map((w) => [w.reason_code, w.evidence]), [['burst', { friends: 3, minutes: 60 }]]);
          assert.equal((await referralOf(ctx, f)).status, 'JOINED', 'it does not move on while it waits');
        }
        const b = await referrer(ctx);
        const slow = [];
        for (let i = 0; i < 3; i += 1) {
          const f = await placed(ctx, b, 'JOINED');
          await ctx.admin.query('update public.plug_referrals set joined_at = joined_at - make_interval(hours => $2) where invitee_user_id = $1', [f.userId, i * 2]);
          slow.push(f);
        }
        for (const f of slow) { await check(ctx, f); assert.deepEqual(await reasons(ctx, f), []); }
      });
    },
  },
  {
    name: 'review pauses what waits, gives nothing new and takes nothing back; yes lets it go on',
    async run(ctx) {
      const staff = await createAdmin(ctx, 'admin_support');
      const a = await referrer(ctx);
      const av = await vendorRow(ctx, a);
      const f = await workingFriend(ctx, a.code);
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED', '4 STARTER_DISCOUNT PENDING_VEST']);
      await bank(ctx, av, '7788', 'Shared Name');
      await bank(ctx, await vendorRow(ctx, f), '7788', 'Shared Name');
      await pastWarranty(ctx, f);
      await check(ctx, f);
      assert.equal((await referralOf(ctx, f)).status, 'FIRST_JOB_PAID');
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED', '4 STARTER_DISCOUNT PENDING_VEST']);
      assert.equal((await rewards(ctx, a)).at(-1).vests_at, null, 'no date is promised');
      // Two more friends would make three active ones. The one under review is not counted.
      await placed(ctx, a, 'ACTIVE');
      await placed(ctx, a, 'ACTIVE');
      await refresh(ctx, a);
      assert.ok(!(await brief(ctx, a)).includes('3 FEE_WAIVER VESTED'));
      const [w] = await reviews(ctx, f);
      await assert.rejects(decide(ctx, a, w.id, true), /permission_denied/);
      await assert.rejects(decide(ctx, staff, w.id, true, 'no'), /reason_required/);
      await decide(ctx, staff, w.id, true);
      assert.equal((await referralOf(ctx, f)).status, 'CLEARED');
      const after = await brief(ctx, a);
      assert.ok(after.includes('3 FEE_WAIVER VESTED') && after.includes('4 STARTER_DISCOUNT VESTED'));
      await check(ctx, f);
      assert.equal((await referralOf(ctx, f)).review_flag, false, 'the same reason does not come back');
      await assert.rejects(decide(ctx, staff, w.id, false), /already_decided/);
      const log = await row(ctx, "select payload from public.audit_log where action = 'plug_review_decided' and record_id::text = $1", [w.id]);
      assert.deepEqual(Object.keys(log.payload).sort(), ['approved', 'reason_code', 'referral_id']);
    },
  },
  {
    name: 'no takes the friend and the rewards back',
    async run(ctx) {
      const staff = await createAdmin(ctx, 'admin_operations');
      const a = await referrer(ctx);
      const f = await activeFriend(ctx, a.code);
      await old(ctx, f);
      await bank(ctx, await vendorRow(ctx, a), '5566', 'One Person');
      await bank(ctx, await vendorRow(ctx, f), '5566', 'One Person');
      await check(ctx, f);
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED']);
      await decide(ctx, staff, (await reviews(ctx, f))[0].id, false);
      const r = await referralOf(ctx, f);
      assert.deepEqual([r.status, r.reverse_reason_code], ['REJECTED', 'review_rejected']);
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT CLAWED_BACK']);
    },
  },
  {
    name: 'a job below the smallest value never clears',
    async run(ctx) {
      const a = await referrer(ctx);
      await withSetting(ctx, 'plug_min_job', 100000000, async () => {
        const f = await clearedFriend(ctx, a.code);
        assert.equal((await referralOf(ctx, f)).status, 'FIRST_JOB_PAID');
      });
      await plugOff(ctx);
    },
  },
];
