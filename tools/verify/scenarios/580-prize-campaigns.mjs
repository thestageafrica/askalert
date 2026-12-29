/** Scenario 580: Prize Draw campaigns. Off, locked behind a legal sign-off, and out of the reach of staff once made. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { row, rpc, staff as createAdmin } from '../p44-fixtures.mjs';
import { person, plugOn, referrer, service } from '../p45-fixtures.mjs';
import { boss as makeBoss, campaign, lagosDay, liveCampaign, picture, save, setDraw, signOff } from '../p46-fixtures.mjs';

export const title = 'Prize Draw: campaigns, checks before going live, and what nobody can change';
export const setup = async (ctx) => ({ boss: await makeBoss(ctx) });
const live = (ctx, who, id) => rpc(ctx, who, "select public.admin_prize_go_live($1, 'Everything is ready') as r", [id]);
const cancel = (ctx, id) => rpc(ctx, ctx.boss, "select public.admin_prize_cancel($1, 'Only a test campaign') as r", [id]);

export const tests = [
  {
    name: 'the switch is off and refuses to go on without a legal sign-off; no user sees a draw',
    async run(ctx) {
      assert.equal((await row(ctx, "select enabled from public.feature_switches where key = 'prize_draw_enabled'")).enabled, false);
      const on = () => rpc(ctx, ctx.boss, "select public.admin_set_feature_switch('prize_draw_enabled', true, 'Trying it out') as r");
      await assert.rejects(on(), /legal_signoff_required/);
      await assert.rejects(setDraw(ctx, true), /legal_signoff_required/, 'not even from the database');
      await plugOn(ctx);
      const a = await referrer(ctx);
      const track = await rpc(ctx, a, "select public.my_plug_track('buyer') as r");
      assert.deepEqual(track.steps.map((s) => s.step), [1, 2, 3, 4, 5]);
      assert.ok(!/prize|draw/i.test(JSON.stringify(track)));
    },
  },
  {
    name: 'a campaign works out its own end date, takes only its own fields and needs a super admin',
    async run(ctx) {
      const id = await save(ctx, ctx.boss, { starts_on: '2027-01-31', status: 'LIVE', seed_commitment: 'x', created_by: null });
      const c = await campaign(ctx, id);
      assert.deepEqual([c.status, c.seed_commitment, c.ends_at.toISOString(), c.terms_version], ['DRAFT', null, '2027-02-27T23:00:00.000Z', 1]);
      await save(ctx, ctx.boss, { starts_on: '2027-01-31', terms_text: 'New words for the terms' }, id);
      assert.equal((await campaign(ctx, id)).terms_version, 2);
      for (const bad of [{ period_months: 4 }, { prize_value_kobo: 0 }, { prize_type: 'CAR' }, { title: '' }, { starts_on: 'soon' }, { max_entries_per_user: 99 }, { eligible_mode: null }]) await assert.rejects(save(ctx, ctx.boss, bad), /fields_invalid/, JSON.stringify(bad));
      for (const role of ['admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) {
        const who = await createAdmin(ctx, role);
        await assert.rejects(save(ctx, who), /permission_denied/);
        for (const call of ['admin_prize_make_seed($1)', "admin_prize_go_live($1, 'a reason')", "admin_prize_cancel($1, 'a reason')", "admin_prize_image_alt($1, 'some words')"]) await assert.rejects(rpc(ctx, who, `select public.${call} as r`, [id]), /permission_denied/);
        await assert.rejects(rpc(ctx, who, "select public.admin_record_legal_signoff('A long enough note about the letter') as r"), /permission_denied/);
        assert.ok((await rpc(ctx, who, 'select public.admin_prize_campaigns() as r')).campaigns.length > 0, 'they can look');
      }
      await assert.rejects(rpc(ctx, await person(ctx), 'select public.admin_prize_campaigns() as r'), /permission_denied/);
      await cancel(ctx, id);
    },
  },
  {
    name: 'going live is refused without the sign-off, the terms, a checked picture with words, or the seed',
    async run(ctx) {
      const refused = async (id, ...need) => assert.rejects(live(ctx, ctx.boss, id), (e) => { assert.deepEqual(e.message.replace('not_ready: ', '').split(','), need); return true; });
      const id = await save(ctx, ctx.boss, { terms_text: '' });
      await refused(id, 'image', 'key', 'legal', 'seed', 'terms');
      await service(ctx, "select public.service_prize_key_seen('k1') as r");
      await refused(id, 'image', 'legal', 'seed', 'terms');
      await signOff(ctx, ctx.boss);
      await refused(id, 'image', 'seed', 'terms');
      await save(ctx, ctx.boss, {}, id);
      await refused(id, 'image', 'seed');
      const hash = await rpc(ctx, ctx.boss, 'select public.admin_prize_make_seed($1) as r', [id]);
      const { seed } = await row(ctx, 'select seed from public.prize_seeds where campaign_id = $1', [id]);
      assert.equal(createHash('sha256').update(seed).digest('hex'), hash, 'what is shown is the hash of the seed');
      assert.ok(!JSON.stringify(await rpc(ctx, ctx.boss, 'select public.admin_prize_campaigns() as r')).includes(seed));
      assert.equal((await row(ctx, 'select count(*)::int as n from public.audit_log where payload::text like $1', [`%${seed}%`])).n, 0);
      await assert.rejects(rpc(ctx, ctx.boss, 'select public.admin_prize_make_seed($1) as r', [id]), /prize_locked/, 'a second seed is refused');
      await refused(id, 'image');
      // The scanner finds the EICAR test file.
      await picture(ctx, ctx.boss, id, { answer: 'rejected' });
      await refused(id, 'image');
      await picture(ctx, ctx.boss, id, { answer: null });
      await refused(id, 'image');
      await picture(ctx, ctx.boss, id);
      await refused(id, 'image');
      await rpc(ctx, ctx.boss, "select public.admin_prize_image_alt($1, 'A red generator') as r", [id]);
      await live(ctx, ctx.boss, id);
      const log = await row(ctx, "select payload from public.audit_log where action = 'prize_campaign_live' and record_id::text = $1", [id]);
      assert.deepEqual(Object.keys(log.payload).sort(), ['reason', 'seed_commitment', 'terms_version']);
      const [second, both, vendor] = [await save(ctx, ctx.boss), await save(ctx, ctx.boss, { eligible_mode: 'both' }), await save(ctx, ctx.boss, { eligible_mode: 'vendor' })];
      const checks = async (which) => (await rpc(ctx, ctx.boss, 'select public.admin_prize_campaigns() as r')).campaigns.find((c) => c.id === which).checks.alone;
      assert.deepEqual([await checks(second), await checks(both), await checks(vendor)], [false, false, true], 'one live campaign for each side');
      for (const x of [id, second, both, vendor]) await cancel(ctx, x);
      const old = await save(ctx, ctx.boss, { starts_on: await lagosDay(ctx, -40) });
      await refused(old, 'dates', 'image', 'seed');
      await cancel(ctx, old);
    },
  },
  {
    name: 'once live nothing about it can be changed, and staff have no way to an entry, a winner or the seed',
    async run(ctx) {
      const id = await liveCampaign(ctx, ctx.boss);
      await assert.rejects(save(ctx, ctx.boss, { prize_value_kobo: 1 }, id), /prize_locked/);
      await assert.rejects(ctx.admin.query('update public.prize_campaigns set prize_value_kobo = 1 where id = $1', [id]), /prize_locked/);
      await assert.rejects(ctx.admin.query("update public.prize_campaigns set seed_commitment = repeat('a', 64) where id = $1", [id]), /prize_locked/);
      await assert.rejects(ctx.admin.query("update public.prize_seeds set seed = repeat('a', 64) where campaign_id = $1", [id]), /prize_locked/);
      await assert.rejects(ctx.admin.query('delete from public.legal_signoffs'), /prize_locked/);
      const p = await person(ctx, { verified: true });
      await ctx.admin.query("insert into public.prize_entries (campaign_id, user_id, ticket_number, source) values ($1, $2, 1, 'REFERRAL')", [id, p.userId]);
      await assert.rejects(ctx.admin.query('update public.prize_entries set user_id = $2 where campaign_id = $1', [id, ctx.boss.userId]), /prize_locked/);
      for (const role of ['authenticated', 'service_role']) {
        for (const sql of ['update public.prize_entries set ticket_number = 9', 'delete from public.prize_entries', "insert into public.prize_winners (campaign_id, user_id, ticket_number, claim_by) values (gen_random_uuid(), gen_random_uuid(), 1, now())",
          "update public.prize_winners set status = 'FORFEITED'", 'update public.prize_draws set winning_ticket = 1', 'select seed from public.prize_seeds', "update public.prize_campaigns set status = 'LIVE'", 'select public.prize_entry_add(gen_random_uuid(), gen_random_uuid(), \'REFERRAL\', 5)']) {
          await assert.rejects(ctx.as({ role, sub: ctx.boss.userId }, (c) => c.query(sql)), /permission denied/, `${role}: ${sql}`);
        }
      }
      await rpc(ctx, ctx.boss, "select public.admin_prize_cancel($1, 'The supplier has none left') as r", [id]);
      const c = await campaign(ctx, id);
      assert.deepEqual([c.status, c.cancel_reason], ['CANCELLED', 'The supplier has none left']);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.prize_entries where campaign_id = $1', [id])).n, 1, 'entries are kept');
    },
  },
  {
    name: 'the free way in works only when the campaign allows it: once, 18 or older, checked number, not staff',
    async run(ctx) {
      const enter = (who, id, adult = true, terms = 1) => rpc(ctx, who, 'select public.my_prize_free_entry($1, $2, $3) as r', [id, adult, terms]);
      const p = await person(ctx, { verified: true });
      const no = await liveCampaign(ctx, ctx.boss);
      await setDraw(ctx, true);
      await assert.rejects(enter(p, no), /entry_closed/);
      await cancel(ctx, no);
      const id = await liveCampaign(ctx, ctx.boss, { free_entry_enabled: true });
      await setDraw(ctx, false);
      await assert.rejects(enter(p, id), /entry_closed/);
      await setDraw(ctx, true);
      await assert.rejects(enter(p, id, false), /adult_required/);
      await assert.rejects(enter(p, id, true, 7), /terms_changed/);
      await assert.rejects(enter(await person(ctx), id), /not_eligible/);
      await assert.rejects(enter(ctx.boss, id), /not_eligible/);
      assert.deepEqual(await enter(p, id), { ticket: 1 });
      await assert.rejects(enter(p, id), /already_entered/);
      assert.deepEqual(await enter(await person(ctx, { verified: true }), id), { ticket: 2 });
      const said = await row(ctx, 'select terms_version, agreed_at is not null as at from public.prize_consents where user_id = $1', [p.userId]);
      assert.deepEqual(said, { terms_version: 1, at: true });
      await setDraw(ctx, false);
      await cancel(ctx, id);
    },
  },
];
