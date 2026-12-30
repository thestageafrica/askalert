/** Scenario 601: cash rewards for people who bring vendors (migration 514). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createVendor } from '../helpers.mjs';
import { dispute, fresh, paidJob, resolve, row, rpc, staff } from '../p44-fixtures.mjs';
import { pastWarranty, person } from '../p45-fixtures.mjs';
import { renderPlanEmail } from '../../../supabase/functions/process-jobs/plan-emails.ts';

export const title = 'Recruiter rewards: terms, first paid job, warranty, limits, fraud, two people to pay, and a private dashboard';
const TERMS = 'Test terms for a scenario. A reward is paid once for each vendor who finishes a first paid job.';
const set = (ctx, key, value) => ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, value]);
const run = (ctx) => ctx.admin.query('select public.recruiter_run()');
const flip = (ctx, on) => ctx.admin.query("update public.feature_switches set enabled = $1 where key = 'recruiter_rewards_enabled'", [on]);
export const setup = async (ctx) => {
  // Rewards of an earlier run on the same database use up the budget.
  await ctx.admin.query('delete from public.recruiter_rewards');
  await ctx.admin.query('delete from public.recruiter_amounts');
  if ((await row(ctx, 'select count(*)::int as n from public.recruiter_terms')).n === 0) {
    await assert.rejects(flip(ctx, true), /recruiter_terms_required/);
    await rpc(ctx, await staff(ctx, 'admin_super'), "select public.admin_save_recruiter_terms($1, 'Approved wording') as r", [TERMS]);
  }
  await set(ctx, 'recruiter_reward', 500000);
  await set(ctx, 'recruiter_month_cap', 5000000);
  await set(ctx, 'recruiter_budget', 100000000);
  await set(ctx, 'recruiter_tax', 5);
  await flip(ctx, true);
  return {};
};
const mine = (ctx, who) => rpc(ctx, who, 'select public.my_recruiter() as r');
async function recruiter(ctx) {
  const who = await person(ctx);
  const { terms } = await mine(ctx, who);
  await rpc(ctx, who, 'select public.recruiter_join($1, true) as r', [terms.version]);
  who.code = (await mine(ctx, who)).code;
  return who;
}
const withBank = async (ctx, who, last4 = String(Math.floor(1000 + Math.random() * 8999))) => {
  who.profileId = (await ctx.admin.query("insert into public.vendor_profiles (user_id, display_name, status) values ($1, 'Test Person', 'draft') returning id", [who.userId])).rows[0].id;
  await ctx.admin.query("insert into public.vendor_bank_accounts (vendor_profile_id, bank_code, bank_name, account_name, account_last4, name_match) values ($1, '058', 'Bank', 'Test Person', $2, 'match')", [who.profileId, last4]);
  return last4;
};
const brought = (ctx, who, vendor) => ctx.admin.query('insert into public.recruit_touches (user_id, invite_id, touched_at) select $1, id, now() from public.recruit_invites where code = $2', [vendor.userId, who.code]);
const reward = (ctx, vendor) => row(ctx, 'select * from public.recruiter_rewards where vendor_profile_id = $1', [vendor.profileId]);
/** A vendor this recruiter brought, whose first job is paid and done. */
async function worked(ctx, who, { past = true, before } = {}) {
  const x = await paidJob(ctx, { done: true });
  await before?.(x);
  await brought(ctx, who, x.vendor);
  if (past) await pastWarranty(ctx, { x });
  await run(ctx);
  return x;
}
const pay = (ctx, who, id, step, note = null) => fresh(ctx, who, 'select public.admin_recruiter_pay($1, $2, $3) as r', [id, step, note]);

export const tests = [
  {
    name: 'Joining needs the tick and the current terms; the switch needs terms; own link and other people’s links do not count',
    async run(ctx) {
      const who = await person(ctx);
      const version = (await mine(ctx, who)).terms.version;
      await assert.rejects(rpc(ctx, who, 'select public.recruiter_join($1, false) as r', [version]), /terms_required/);
      await assert.rejects(rpc(ctx, who, 'select public.recruiter_join($1, true) as r', [version + 1]), /terms_required/);
      const r = await recruiter(ctx);
      assert.match(r.code, /^[A-HJ-NP-Z2-9]{10}$/);
      await withBank(ctx, r);
      assert.equal((await rpc(ctx, r, 'select public.vendor_invite_claim($1, now()) as r', [r.code])).reason, 'own_link');
      await assert.rejects(rpc(ctx, r, 'select public.admin_recruiter_rewards() as r'), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.my_recruiter()')), /permission denied/);
      await flip(ctx, false);
      assert.equal((await mine(ctx, await person(ctx))).state, 'closed');
      assert.equal((await mine(ctx, r)).state, 'paused');
      await flip(ctx, true);
    },
  },
  {
    name: 'Earned on approval and a first paid job, ready only after the warranty, with tax taken out and both amounts kept',
    async run(ctx) {
      const r = await recruiter(ctx);
      const idle = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await brought(ctx, r, idle);
      const x = await worked(ctx, r, { past: false });
      assert.equal((await reward(ctx, idle)).status, 'waiting');
      let w = await reward(ctx, x.vendor);
      assert.deepEqual([w.status, w.gross_minor, w.tax_minor, w.net_minor], ['checking', 500000, 25000, 475000]);
      await assert.rejects(pay(ctx, await staff(ctx, 'admin_finance'), w.id, 'ask'), /not_ready/);
      await pastWarranty(ctx, { x });
      await run(ctx);
      w = await reward(ctx, x.vendor);
      assert.equal(w.status, 'ready');
      // A changed amount is for new rewards only.
      const boss = await staff(ctx, 'admin_super');
      const own = (category) => rpc(ctx, boss, "select public.admin_save_recruiter_amount($1, 700000, 'Harder to find') as r", [category]);
      await own(w.category_slug);
      await run(ctx);
      assert.equal((await reward(ctx, x.vendor)).gross_minor, 500000);
      assert.equal((await reward(ctx, (await worked(ctx, r, { before: (n) => own(n.w.cat) })).vendor)).gross_minor, 700000);
      await ctx.admin.query('delete from public.recruiter_amounts');
    },
  },
  {
    name: 'Two people pay it: not the same person, not the recruiter, a fresh code, and again when the bank account changed',
    async run(ctx) {
      const r = await recruiter(ctx);
      const x = await worked(ctx, r);
      const w = await reward(ctx, x.vendor);
      const [one, two, ops] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_super'), await staff(ctx, 'admin_operations')];
      await assert.rejects(pay(ctx, one, w.id, 'ask'), /bank_missing/);
      await withBank(ctx, r);
      await assert.rejects(pay(ctx, ops, w.id, 'ask'), /permission_denied/);
      await pay(ctx, one, w.id, 'ask');
      await assert.rejects(pay(ctx, one, w.id, 'paid', 'TRF 1234'), /not_ready/);
      await assert.rejects(pay(ctx, one, w.id, 'approve'), /own_request/);
      await assert.rejects(rpc(ctx, two, "select public.admin_recruiter_pay($1, 'approve') as r", [w.id]), /fresh_code_required/);
      await ctx.admin.query("update public.vendor_bank_accounts set account_last4 = '9911' where vendor_profile_id = $1", [r.profileId]);
      assert.equal((await pay(ctx, two, w.id, 'approve')).code, 'ask_again');
      await pay(ctx, one, w.id, 'ask');
      assert.equal((await pay(ctx, two, w.id, 'approve')).status, 'approved');
      await assert.rejects(pay(ctx, one, w.id, 'paid', 'x'), /reference_required/);
      assert.equal((await pay(ctx, one, w.id, 'paid', 'TRF 1234')).status, 'paid');
      const books = await rpc(ctx, one, 'select public.admin_recruiter_books() as r');
      assert.ok(books[0].gross_minor === books[0].tax_minor + books[0].net_minor && books[0].rewards >= 1);
      const mails = (await ctx.admin.query("select title, body, kind, path, mode, email_status from public.plan_notices where user_id = $1 order by created_at", [r.userId])).rows;
      assert.deepEqual(mails.map((m) => m.title), ['You earned a reward', 'Your reward was paid']);
      assert.match(mails[1].body, /₦4,750\.00/);
      assert.equal((await row(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'recruiter.update'", [r.userId])).n, 2);
      const mail = renderPlanEmail({ ...mails[1], id: 'x', user_id: r.userId, email: 'a@b.test' }, { logoUrl: 'https://www.askalert.com/l.png', siteUrl: 'https://www.askalert.com' });
      assert.match(mail.text, /\/app\/recruiter\//);
      assert.ok(!/plan does not renew/i.test(mail.text));
      // A refund after it was paid changes nothing: the window had passed.
      await ctx.admin.query("insert into public.payment_fee_events (payment_id, kind, amount_minor, ref) values ($1, 'chargeback', 4500000, $2)", [x.payment.payment_id, randomUUID()]);
      await run(ctx);
      assert.equal((await reward(ctx, x.vendor)).status, 'paid');
    },
  },
  {
    name: 'A lost dispute, a refund, or a fraud decision inside the window cancels it',
    async run(ctx) {
      const r = await recruiter(ctx);
      const lost = await worked(ctx, r, { past: false });
      await resolve(ctx, lost.ops, await dispute(ctx, lost), 'refund_full');
      const back = await worked(ctx, r, { past: false });
      await ctx.admin.query("insert into public.refunds (payment_id, amount_minor, kind, status, reason) values ($1, 4500000, 'full', 'pending', 'Test refund')", [back.payment.payment_id]);
      const bad = await worked(ctx, r, { past: false });
      const ops = await staff(ctx, 'admin_operations');
      const id = (await reward(ctx, bad.vendor)).id;
      const decide = (what) => rpc(ctx, ops, "select public.admin_recruiter_review($1, $2, 'Looked at both accounts') as r", [id, what]);
      await decide('flag');
      await pastWarranty(ctx, { x: bad });
      await run(ctx);
      assert.equal((await reward(ctx, bad.vendor)).status, 'checking', 'a flag keeps it from being ready');
      await decide('clear');
      assert.equal((await reward(ctx, bad.vendor)).status, 'ready');
      await decide('cancel');
      const why = async (x) => { const w = await reward(ctx, x.vendor); return [w.status, w.cancel_reason]; };
      assert.deepEqual([await why(lost), await why(back), await why(bad)], [['cancelled', 'dispute_lost'], ['cancelled', 'refunded'], ['cancelled', 'fraud']]);
    },
  },
  {
    name: 'The same person is refused by bank account, device and phone, against the recruiter and against vendors brought before',
    async run(ctx) {
      const r = await recruiter(ctx);
      const last4 = await withBank(ctx, r);
      const device = randomUUID();
      const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
      const bank = (v) => ctx.admin.query("insert into public.vendor_bank_accounts (vendor_profile_id, bank_code, bank_name, account_name, account_last4, name_match) values ($1, '058', 'Bank', 'Test Person', $2, 'match')", [v.profileId, last4]);
      const useDevice = (u) => ctx.admin.query('insert into public.account_devices (user_id, device_hash) values ($1, $2)', [u, device]);
      const usePhone = (u) => ctx.admin.query('insert into public.verified_phones (user_id, phone_e164, released_at) values ($1, $2, now())', [u, phone]);
      const join = async (mark) => { const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' }); await brought(ctx, r, v); await mark?.(v); await run(ctx); return (await reward(ctx, v)).cancel_reason; };
      assert.equal(await join(bank), 'same_bank_account');
      assert.equal(await join((v) => useDevice(v.userId)), null, 'first time on this device');
      assert.equal(await join((v) => useDevice(v.userId)), 'same_device');
      assert.equal(await join((v) => usePhone(v.userId)), null);
      assert.equal(await join((v) => usePhone(v.userId)), 'same_phone');
    },
  },
  {
    name: 'The monthly limit and the budget make a reward wait, and the programme stops by itself when the budget is used',
    async run(ctx) {
      const r = await recruiter(ctx);
      await set(ctx, 'recruiter_month_cap', 700000);
      const first = await worked(ctx, r);
      const second = await worked(ctx, r);
      const seen = async (x) => { const w = await reward(ctx, x.vendor); return [w.status, w.wait_reason]; };
      assert.deepEqual([await seen(first), await seen(second)], [['ready', null], ['waiting', 'month_cap']]);
      await set(ctx, 'recruiter_month_cap', 5000000);
      const spent = Number((await row(ctx, 'select public.recruiter_spent() as n')).n);
      await set(ctx, 'recruiter_budget', spent + 100000);
      await run(ctx);
      assert.deepEqual(await seen(second), ['waiting', 'budget']);
      await set(ctx, 'recruiter_budget', spent);
      assert.equal((await mine(ctx, r)).state, 'paused');
      assert.equal((await mine(ctx, await person(ctx))).state, 'closed');
      await set(ctx, 'recruiter_budget', 100000000);
      await run(ctx);
      assert.deepEqual(await seen(second), ['ready', null]);
    },
  },
  {
    name: 'One level only, and the recruiter sees counts, statuses and amounts: no vendor, no other recruiter',
    async run(ctx) {
      const top = await recruiter(ctx);
      const x = await worked(ctx, top);
      const next = { userId: x.vendor.userId };
      await rpc(ctx, next, 'select public.recruiter_join($1, true) as r', [(await mine(ctx, next)).terms.version]);
      next.code = (await mine(ctx, next)).code;
      const y = await worked(ctx, next);
      assert.equal((await reward(ctx, y.vendor)).recruiter_user_id, next.userId);
      const all = await mine(ctx, top);
      assert.deepEqual([all.signed_up, all.approved, all.rewards.length], [1, 1, 1]);
      assert.deepEqual(Object.keys(all.rewards[0]).sort(), ['at', 'gross_minor', 'net_minor', 'ref', 'status', 'tax_minor', 'wait', 'why']);
      const text = JSON.stringify(all);
      for (const secret of [x.vendor.userId, x.vendor.profileId, x.bookingId, y.vendor.profileId]) assert.ok(!text.includes(secret));
      const ops = await staff(ctx, 'admin_operations');
      await rpc(ctx, ops, "select public.admin_stop_recruiter($1, 'Broke the terms') as r", [top.userId]);
      assert.deepEqual([(await mine(ctx, top)).state, (await mine(ctx, top)).code], ['stopped', null]);
      assert.ok((await rpc(ctx, ops, 'select public.admin_recruiter_rewards() as r')).rows.every((w) => w.bank === null), 'operations sees no bank account');
    },
  },
];
