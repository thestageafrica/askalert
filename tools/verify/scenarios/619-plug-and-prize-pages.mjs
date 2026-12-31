/** Scenario 619: what the new Plug Track and Prize Draw pages read, and the share words staff can change (migrations 534 and 535). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { row, rpc, staff } from '../p44-fixtures.mjs';
import { placed, plugOff, plugOn, referrer, refresh, rewards } from '../p45-fixtures.mjs';
import { agree, back, boss as makeBoss, card, clean, liveCampaign, setDraw } from '../p46-fixtures.mjs';

export const title = 'Plug Track and Prize Draw pages: amounts, dates and the clock from the server, share words by a super admin only';

const track = (ctx, who) => rpc(ctx, who, "select public.my_plug_track('buyer') as r");
const page = (ctx, who, mode = 'buyer') => rpc(ctx, who, 'select public.my_prize_page($1) as r', [mode]);
const saveText = (ctx, who, text, why = 'A clearer invite') => rpc(ctx, who, 'select public.admin_save_plug_share_text($1, $2) as r', [text, why]);
const sql = (dir, name, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000${name}${end}`, import.meta.url), 'utf8');

export async function setup(ctx) {
  await plugOn(ctx);
  return { boss: await makeBoss(ctx), others: [await staff(ctx, 'admin_operations'), await staff(ctx, 'admin_support')] };
}

// Its own database: it takes a migration off and on.
export const ownDatabase = true;

export const tests = [
  {
    name: 'the track gives each reward its kind, amount and what is left, and an ended reward its date',
    async run(ctx) {
      const a = await referrer(ctx);
      await refresh(ctx, a);
      const [saved] = await rewards(ctx, a);
      const before = await track(ctx, a);
      const first = before.steps[0].rewards[0];
      assert.deepEqual([first.status, first.amount_minor, first.left_minor, first.kind], ['earned', saved.amount_minor, saved.amount_minor - saved.used_minor, saved.kind]);
      assert.deepEqual([before.reward_days, before.wait_days], [90, 7]);
      for (const reward of before.steps.flatMap((s) => s.rewards)) assert.ok(reward.kind && Number.isInteger(reward.amount_minor) && Number.isInteger(reward.left_minor));
      assert.ok(before.steps.slice(1).flatMap((s) => s.rewards).every((r) => r.left_minor === 0), 'nothing is left of a reward that was not earned');
      await ctx.admin.query("update public.plug_rewards set status = 'EXPIRED' where id = $1", [saved.id]);
      const ended = (await track(ctx, a)).steps[0].rewards[0];
      assert.deepEqual([ended.status, ended.left_minor], ['expired', 0]);
      assert.ok(ended.date, 'an ended reward has its date');
    },
  },
  {
    name: 'a friend has the date they joined and nothing that says who they are',
    async run(ctx) {
      const a = await referrer(ctx);
      const one = await placed(ctx, a, 'ACTIVE');
      await placed(ctx, a, 'JOINED');
      await ctx.admin.query('update public.plug_referrals set review_flag = true where invitee_user_id = $1', [one.userId]);
      const { friends } = await track(ctx, a);
      assert.equal(friends.length, 2);
      for (const f of friends) assert.deepEqual(Object.keys(f).sort(), ['checking', 'joined_at', 'n', 'name', 'status']);
      assert.deepEqual(friends.map((f) => f.checking).sort(), [false, true]);
      assert.ok(friends.every((f) => f.name === null && !Number.isNaN(Date.parse(f.joined_at))));
    },
  },
  {
    name: 'only a super admin changes the share words, with a reason, both places for the code and link, and no promise',
    async run(ctx) {
      const good = 'Try AskAlert in Lekki with my code {code}: {link}';
      for (const who of ctx.others) await assert.rejects(saveText(ctx, who, good), /permission_denied/);
      await assert.rejects(rpc(ctx, await referrer(ctx), 'select public.admin_plug_share_text() as r'), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_plug_share_text()')), /permission denied/);
      await assert.rejects(saveText(ctx, ctx.boss, good, 'short'), /reason_required/);
      for (const bad of ['Join AskAlert with my code {code} today', 'Join AskAlert with my link {link} today', `${good} https://other.example`, `${good} and get cash`, `${good} you win`, 'x {code} {link}']) await assert.rejects(saveText(ctx, ctx.boss, bad), /share_text_invalid/, bad);
      const a = await referrer(ctx);
      assert.match((await track(ctx, a)).share_text, /^Join me on AskAlert to find trusted vendors and get quotes fast/);
      await saveText(ctx, ctx.boss, good);
      assert.equal((await track(ctx, a)).share_text, good);
      assert.equal((await rpc(ctx, ctx.others[1], 'select public.admin_plug_share_text() as r')).text, good);
      const log = await row(ctx, "select payload from public.audit_log where action = 'plug_share_text_changed' order by created_at desc limit 1");
      assert.deepEqual(log.payload, { reason: 'A clearer invite' });
      await ctx.admin.query("delete from public.app_settings where key = 'plug.share_text'");
    },
  },
  {
    name: 'the draw page says off, then upcoming, then gives the same draw as before with the clock and the rule',
    async run(ctx) {
      await clean(ctx);
      const a = await referrer(ctx);
      await setDraw(ctx, false);
      assert.deepEqual(await page(ctx, a), { on: false });
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.my_prize_page('buyer')")), /permission denied/);
      const id = await liveCampaign(ctx, ctx.boss, { entries_per_referrals: 1 });
      await setDraw(ctx, true);
      await back(ctx, id, -3);
      const soon = await page(ctx, a);
      assert.equal(soon.prize, null);
      assert.equal(soon.upcoming.title, 'A new generator');
      assert.equal((await page(ctx, a, 'vendor')).upcoming, null, 'a buyers draw is not shown to vendors');
      await back(ctx, id, 3);
      await placed(ctx, a, 'CLEARED');
      await agree(ctx, a, id);
      const { prize, now, upcoming } = await page(ctx, a);
      const { per, min_job_kobo, drand_value, ...rest } = prize;
      assert.deepEqual([per, min_job_kobo, drand_value, upcoming], [1, 0, null, null]);
      const same = await card(ctx, a);
      // Reading either one marks the ticket as seen, so that mark is left out.
      const plain = (p) => ({ ...p, tickets: p.tickets.map((t) => t.n) });
      assert.deepEqual(plain(rest), plain(same));
      assert.equal(prize.tickets.length, 1);
      assert.ok(Math.abs(Date.parse(now) - Date.now()) < 60_000, 'the clock is the server’s');
    },
  },
  {
    name: 'past draws: the last three, a name only with permission and after the person confirmed, never one passed on',
    async run(ctx) {
      await clean(ctx);
      await setDraw(ctx, true);
      const a = await referrer(ctx);
      const [ada, bola, chi, dayo, efe] = [await referrer(ctx), await referrer(ctx), await referrer(ctx), await referrer(ctx), await referrer(ctx)];
      const second = await makeBoss(ctx);
      const terms = 'Terms for the test campaign';
      const past = async (days, title, people) => {
        const { id } = await row(ctx, `insert into public.prize_campaigns (title, prize_type, prize_value_kobo, period_months, starts_at, ends_at, status, eligible_mode, terms_text, created_by)
          values ($1, 'PHYSICAL', 100, 1, now() - interval '200 days', now() - make_interval(days => $2), 'DRAWN', 'buyer', $3, $4) returning id`, [title, days, terms, ctx.boss.userId]);
        await ctx.admin.query("insert into public.prize_draws (campaign_id, run_by, second_approver, run_at, status, winning_index, winning_ticket) values ($1, $2, $4, now() - make_interval(days => $3), 'DRAWN', 0, 1)", [id, ctx.boss.userId, days, second.userId]);
        let place = 0;
        for (const [who, status, consent] of people) await ctx.admin.query('insert into public.prize_winners (campaign_id, user_id, ticket_number, place, claim_by, status, name_consent) values ($1, $2, $3, $3, now(), $4, $5)', [id, who.userId, ++place, status, consent]);
        return id;
      };
      await past(10, 'One', [[ada, 'VERIFIED', true]]);
      await past(20, 'Two', [[bola, 'FULFILLED', false]]);
      await past(30, 'Three', [[chi, 'UNCLAIMED', true], [dayo, 'NOTIFIED', true]]);
      await past(40, 'Four', [[efe, 'VERIFIED', true]]);
      const got = (await page(ctx, a)).past;
      assert.deepEqual(got.map((d) => [d.title, d.ticket, d.name]), [['One', 1, 'Plug'], ['Two', 1, null], ['Three', 2, null]]);
      for (const d of got) assert.deepEqual(Object.keys(d).sort(), ['drawn_at', 'id', 'name', 'ticket', 'title']);
    },
  },
  {
    name: 'the rollbacks run and the migrations apply again',
    async run(ctx) {
      await setDraw(ctx, false);
      await ctx.admin.query(sql('rollbacks', '535_prize_page', '.down.sql'));
      await ctx.admin.query(sql('rollbacks', '534_plug_page', '.down.sql'));
      const a = await referrer(ctx);
      const old = await track(ctx, a);
      assert.ok(!('share_text' in old) && !('kind' in old.steps[0].rewards[0]) && old.steps.length >= 5);
      await ctx.admin.query(sql('migrations', '534_plug_page', '.sql'));
      await ctx.admin.query(sql('migrations', '535_prize_page', '.sql'));
      assert.ok('share_text' in await track(ctx, a));
      await plugOff(ctx);
      assert.deepEqual(await track(ctx, a), { on: false });
    },
  },
];
