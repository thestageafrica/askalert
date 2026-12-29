/** Scenario 582: the draw itself, worked out again from what is published, and giving the prize. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { row, rpc, staff as createAdmin } from '../p44-fixtures.mjs';
import { person, placed, plugOn, referrer, service } from '../p45-fixtures.mjs';
import { agree, boss as makeBoss, campaign, card, clean, liveCampaign, picture, run, setDraw, tickets, toEnd } from '../p46-fixtures.mjs';
import { publicNumber, readRound, runPrizeDraws } from '../../../supabase/functions/_shared/prize-draw.ts';

export const title = 'Prize Draw: two super admins, the public number, the result anyone can check, and the prize';
export const setup = async (ctx) => { await plugOn(ctx); return { boss: await makeBoss(ctx), second: await makeBoss(ctx) }; };

// A real round of the public network. Its number is the SHA-256 of its signature.
const REAL = { round: 1000000, signature: '83ad29e4c409f9470fc2ef02f90214df49e02b441a1a241a82d622d9f608ef98fd8b11a029f1bee9d9e83b45088abe72', randomness: 'b22aad4794f7451896f7a371aa46106fd84d919f3f569acd5b2fddf1d1440af3' };
const sha = (text) => createHash('sha256').update(text).digest('hex');
const fake = (round) => { const signature = sha(`a${round}`) + sha(`b${round}`).slice(0, 32); return { round, signature, randomness: createHash('sha256').update(Buffer.from(signature, 'hex')).digest('hex') }; };
const roundOf = (url) => Number(url.split('/').at(-1));
/** The server job, with the outside world replaced. */
const work = (ctx, { get = async (url) => fake(roundOf(url)), mail = async () => true } = {}) => runPrizeDraws({
  rpc: async (name, args = {}) => {
    const keys = Object.keys(args);
    try { return { data: await service(ctx, `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, Object.values(args)), error: null }; } catch (error) { return { data: null, error }; }
  }, get, mail,
});
const ask = (ctx, who, id) => rpc(ctx, who, 'select public.admin_prize_ask_draw($1) as r', [id]);
const confirm = (ctx, who, id) => rpc(ctx, who, 'select public.admin_prize_confirm_draw($1) as r', [id]);
const shown = async (ctx, id) => (await ctx.as({ role: 'anon' }, (c) => c.query('select public.prize_public($1) as r', [id]))).rows[0].r[0];
const winners = async (ctx, id) => (await ctx.admin.query('select * from public.prize_winners where campaign_id = $1 order by place', [id])).rows;
/** A closed campaign in which `n` people have one ticket each. */
async function closed(ctx, n, more = {}) {
  await clean(ctx);
  const id = await liveCampaign(ctx, ctx.boss, { entries_per_referrals: 1, max_entries_per_user: 1, ...more });
  await setDraw(ctx, true);
  const people = [];
  for (let i = 0; i < n; i += 1) {
    const a = await referrer(ctx);
    await placed(ctx, a, 'CLEARED');
    await agree(ctx, a, id);
    people.push(a);
  }
  await toEnd(ctx, id);
  // The announced round has come out.
  await ctx.admin.query('alter table public.prize_campaigns disable trigger prize_keep');
  await ctx.admin.query('update public.prize_campaigns set drand_round = 9000000 + (random() * 1000)::int where id = $1', [id]);
  await ctx.admin.query('alter table public.prize_campaigns enable trigger prize_keep');
  return { id, people };
}
async function drawn(ctx, n, more) {
  const x = await closed(ctx, n, more);
  await ask(ctx, ctx.boss, x.id);
  await confirm(ctx, ctx.second, x.id);
  assert.equal((await work(ctx)).drawn, 1);
  const [w] = await winners(ctx, x.id);
  return { ...x, w, who: x.people.find((p) => p.userId === w.user_id) };
}
const details = { name: 'Ada Winner', phone: '08030000000', way: 'deliver', address: '12 Admiralty Way, Lekki' };
const sayYes = (ctx, who, w, d = details, consent = false) => rpc(ctx, who, 'select public.my_prize_confirm($1, $2, $3) as r', [w.id, consent, JSON.stringify(d)]);
const step = (ctx, who, w, name, ref = null, tax = null) => rpc(ctx, who, 'select public.admin_prize_fulfil($1, $2, $3, $4) as r', [w.id, name, ref, tax]);

export const tests = [
  {
    name: 'the public number is used only when it is for the round, fits its signature, and the servers agree',
    async run() {
      assert.equal(await readRound(REAL, 1000000), REAL.randomness, 'a real one');
      assert.equal(await readRound(REAL, 1000001), null);
      assert.equal(await readRound({ ...REAL, randomness: 'a'.repeat(64) }, 1000000), null);
      assert.equal(await readRound(null, 1), null);
      const by = (first, second) => (url) => (url.includes('api.drand') ? first : second);
      const down = () => Promise.reject(new Error('down'));
      assert.equal(await publicNumber(async () => REAL, 1000000), REAL.randomness);
      assert.equal(await publicNumber((url) => (url.includes('api.drand') ? down() : Promise.resolve(REAL)), 1000000), REAL.randomness, 'one server is enough');
      assert.equal(await publicNumber(down, 1000000), null);
      const other = { ...fake(1), round: 1000000 };
      assert.equal(await publicNumber(async (url) => by(REAL, other)(url), 1000000), null, 'two answers that differ');
    },
  },
  {
    name: 'one super admin cannot run the draw, nor can anybody else; a second run is refused',
    async run(ctx) {
      const { id } = await closed(ctx, 3);
      const ops = await createAdmin(ctx, 'admin_operations');
      await assert.rejects(ask(ctx, ops, id), /permission_denied/);
      await assert.rejects(confirm(ctx, ctx.second, id), /not_found/, 'nobody asked yet');
      await ask(ctx, ctx.boss, id);
      await assert.rejects(ask(ctx, ctx.second, id), /already_asked/);
      await assert.rejects(confirm(ctx, ctx.boss, id), /second_admin_required/);
      await assert.rejects(confirm(ctx, ops, id), /permission_denied/);
      assert.deepEqual(await work(ctx), { drawn: 0, missed: 0, mailed: 0 }, 'one yes is not enough');
      await confirm(ctx, ctx.second, id);
      const d = await row(ctx, 'select * from public.prize_draws where campaign_id = $1', [id]);
      await assert.rejects(service(ctx, 'select public.service_prize_draw($1, 5, $2) as r', [d.id, 'a'.repeat(64)]), /wrong_round/);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: ctx.boss.userId }, (c) => c.query('select public.service_prize_draw($1, 5, $2)', [d.id, 'a'.repeat(64)])), /permission denied/, 'staff cannot send a number');
      assert.deepEqual(await work(ctx), { drawn: 1, missed: 0, mailed: 0 });
      assert.deepEqual(await work(ctx, { mail: async () => false }), { drawn: 0, missed: 0, mailed: 0 }, 'a mail that fails is tried again');
      assert.deepEqual(await work(ctx), { drawn: 0, missed: 0, mailed: 1 });
      assert.deepEqual(await work(ctx), { drawn: 0, missed: 0, mailed: 0 });
      const round = Number((await campaign(ctx, id)).drand_round);
      await assert.rejects(service(ctx, 'select public.service_prize_draw($1, $2, $3) as r', [d.id, round, 'b'.repeat(64)]), /already_drawn/);
      await assert.rejects(confirm(ctx, ctx.second, id), /already_drawn/);
      await assert.rejects(ask(ctx, ctx.boss, id), /prize_locked/);
      await assert.rejects(ctx.admin.query('update public.prize_draws set winning_ticket = 1 where id = $1', [d.id]), /prize_locked/);
    },
  },
  {
    name: 'anyone can work the result out again from what is published, and it names nobody',
    async run(ctx) {
      for (const n of [1, 7]) {
        const { id, w } = await drawn(ctx, n);
        const p = await shown(ctx, id);
        assert.equal(sha(p.draw.seed), p.seed_commitment, 'the seed is the one promised before');
        assert.equal(sha(p.tickets.join(',')), p.entries_hash);
        assert.equal(p.draw.drand_value, fake(p.drand_round).randomness);
        const index = Number(BigInt(`0x${sha(p.draw.seed + p.entries_hash + p.draw.drand_value)}`) % BigInt(p.entries_count));
        assert.deepEqual([p.draw.winning_index, p.draw.winning_ticket, p.draw.reduced], [index, p.tickets[index], false]);
        assert.equal(w.ticket_number, p.draw.winning_ticket);
        assert.ok(!JSON.stringify(p).includes(w.user_id) && !/@/.test(JSON.stringify(p)));
        assert.deepEqual(p.winners, [{ ticket: w.ticket_number, status: 'NOTIFIED', name: null }]);
      }
      await setDraw(ctx, false);
      assert.equal(await shown(ctx, null), undefined, 'nothing while the switch is off');
      await setDraw(ctx, true);
    },
  },
  {
    name: 'before the draw the seed is not shown; no tickets means no winner',
    async run(ctx) {
      const { id } = await closed(ctx, 0);
      const before = await shown(ctx, id);
      assert.deepEqual([before.draw, before.winners, before.tickets, before.entries_count], [null, null, [], 0]);
      assert.ok(before.seed_commitment && before.drand_round && before.terms);
      const { seed } = await row(ctx, 'select seed from public.prize_seeds where campaign_id = $1', [id]);
      assert.ok(!JSON.stringify(before).includes(seed));
      await ask(ctx, ctx.boss, id);
      await confirm(ctx, ctx.second, id);
      assert.deepEqual((await row(ctx, 'select status, winning_ticket from public.prize_draws where campaign_id = $1', [id])), { status: 'NO_ENTRIES', winning_ticket: null });
      assert.deepEqual([await winners(ctx, id), (await campaign(ctx, id)).status], [[], 'DRAWN']);
    },
  },
  {
    name: 'without the public number it waits; after an hour and three tries staff may go on, and that is shown',
    async run(ctx) {
      const { id } = await closed(ctx, 4);
      await ask(ctx, ctx.boss, id);
      await confirm(ctx, ctx.second, id);
      const without = () => rpc(ctx, ctx.boss, "select public.admin_prize_draw_without($1, 'The public service is down') as r", [id]);
      for (let i = 0; i < 3; i += 1) assert.equal((await work(ctx, { get: () => Promise.reject(new Error('down')) })).missed, 1);
      assert.ok(await row(ctx, "select 1 as y from public.admin_notifications where dedupe_key like 'job-alert:prize_draw:public_number_missing:%'"));
      await assert.rejects(without(), /too_early/);
      await ctx.admin.query("update public.prize_draws set approved_at = approved_at - interval '61 minutes' where campaign_id = $1", [id]);
      await without();
      const p = await shown(ctx, id);
      assert.deepEqual([p.draw.reduced, p.draw.drand_value], [true, null]);
      assert.equal(p.draw.winning_ticket, p.tickets[Number(BigInt(`0x${sha(p.draw.seed + p.entries_hash)}`) % BigInt(p.entries_count))]);
      const log = await row(ctx, "select payload from public.audit_log where action = 'prize_draw_reduced' and record_id::text = $1", [id]);
      assert.equal(log.payload.reason, 'The public service is down');
    },
  },
  {
    name: 'a prize not confirmed in time, or taken away, goes to the next ticket by the same rule',
    async run(ctx) {
      const { id, w, who } = await drawn(ctx, 3);
      const all = await tickets(ctx, id);
      const from = all.indexOf(w.ticket_number);
      assert.equal((await card(ctx, who)).winner.status, 'NOTIFIED');
      await ctx.admin.query("update public.prize_winners set claim_by = now() - interval '1 minute' where id = $1", [w.id]);
      await assert.rejects(sayYes(ctx, who, w), /prize_locked/);
      await run(ctx);
      let list = await winners(ctx, id);
      assert.deepEqual(list.map((x) => [x.ticket_number, x.status]), [[w.ticket_number, 'UNCLAIMED'], [all[(from + 1) % 3], 'NOTIFIED']]);
      const ops = await createAdmin(ctx, 'admin_operations');
      const lose = (staff) => rpc(ctx, staff, "select public.admin_prize_forfeit($1, 'Asked us to pass it on') as r", [list[1].id]);
      await assert.rejects(lose(ops), /permission_denied/);
      await lose(ctx.boss);
      list = await winners(ctx, id);
      assert.deepEqual(list.map((x) => x.status), ['UNCLAIMED', 'FORFEITED', 'NOTIFIED']);
      assert.equal(list[2].ticket_number, all[(from + 2) % 3]);
      await rpc(ctx, ctx.boss, "select public.admin_prize_forfeit($1, 'Asked us to pass it on') as r", [list[2].id]);
      assert.equal((await winners(ctx, id)).length, 3, 'nobody is made a winner by hand');
      assert.deepEqual((await shown(ctx, id)).winners.map((x) => x.status), ['UNCLAIMED', 'FORFEITED', 'FORFEITED']);
    },
  },
  {
    name: 'an item: details are asked after the win, kept encrypted, opened with a reason; handed over only with a scanned photo',
    async run(ctx) {
      const { id, w, who, people } = await drawn(ctx, 2);
      const other = people.find((p) => p !== who);
      await assert.rejects(sayYes(ctx, other, w), /not_found/);
      for (const bad of [{ ...details, phone: 'call me' }, { ...details, way: 'drone' }, { ...details, address: 'Lekki' }, { ...details, name: '' }]) await assert.rejects(sayYes(ctx, who, w, bad), /fields_invalid/);
      await sayYes(ctx, who, w, { ...details, bank: 'Not needed' }, true);
      const sealed = await row(ctx, "select encode(sealed, 'escape') as s from public.prize_winner_details where winner_id = $1", [w.id]);
      for (const word of ['Ada', '0803', 'Admiralty']) assert.ok(!sealed.s.includes(word));
      const ops = await createAdmin(ctx, 'admin_operations');
      const open = (staff, why = 'To arrange delivery') => rpc(ctx, staff, 'select public.admin_prize_details($1, $2) as r', [w.id, why]);
      await assert.rejects(open(await createAdmin(ctx, 'admin_support')), /permission_denied/);
      await assert.rejects(open(ops, ''), /reason_required/);
      assert.deepEqual(await open(ops), details, 'what is not needed was not kept');
      for (const { payload } of (await ctx.admin.query("select payload from public.audit_log where record_id::text = $1", [id])).rows) assert.ok(!/Ada|0803|Admiralty/.test(JSON.stringify(payload)));
      await assert.rejects(step(ctx, ops, w, 'PAID', 'REF123'), /step_invalid/);
      await step(ctx, ops, w, 'READY');
      await step(ctx, ops, w, 'OUT_FOR_DELIVERY');
      await assert.rejects(step(ctx, ops, w, 'HANDED_OVER'), /proof_required/);
      await picture(ctx, ops, w.id, { kind: 'prize_proof', answer: 'rejected' });
      await assert.rejects(step(ctx, ops, w, 'HANDED_OVER'), /proof_required/);
      await picture(ctx, ops, w.id, { kind: 'prize_proof' });
      await step(ctx, ops, w, 'HANDED_OVER');
      const [end] = await winners(ctx, id);
      assert.deepEqual([end.status, !!end.proof_path, (await campaign(ctx, id)).status, (await card(ctx, who)).winner.step], ['FULFILLED', true, 'FULFILLED', 'HANDED_OVER']);
      assert.equal((await shown(ctx, id)).winners[0].name, 'Plug', 'a first name, because the person said yes');
      await assert.rejects(rpc(ctx, ctx.boss, "select public.admin_prize_forfeit($1, 'Too late for this') as r", [w.id]), /prize_locked/);
      await ctx.admin.query("update public.prize_winners set fulfilled_at = fulfilled_at - interval '31 days' where id = $1", [w.id]);
      await run(ctx);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.prize_winner_details where winner_id = $1', [w.id])).n, 0, 'removed after 30 days');
    },
  },
  {
    name: 'cash: one payment by hand, recorded with its reference and tax note; no wallet moves',
    async run(ctx) {
      const { id, w, who } = await drawn(ctx, 1, { prize_type: 'CASH', prize_value_kobo: 10000000 });
      const wallets = () => row(ctx, 'select count(*)::int as n, coalesce(sum(balance_minor), 0)::text as s from public.credit_wallets where user_id = $1', [who.userId]);
      const before = await wallets();
      await assert.rejects(sayYes(ctx, who, w, { name: 'Ada Winner', bank: 'Test Bank', account: '123' }), /fields_invalid/);
      await sayYes(ctx, who, w, { name: 'Ada Winner', bank: 'Test Bank', account: '0123456789' });
      const [money, ops] = [await createAdmin(ctx, 'admin_finance'), await createAdmin(ctx, 'admin_operations')];
      await assert.rejects(rpc(ctx, ops, "select public.admin_prize_details($1, 'Looking around') as r", [w.id]), /permission_denied/);
      assert.equal((await rpc(ctx, money, "select public.admin_prize_details($1, 'To pay the prize') as r", [w.id])).account, '0123456789');
      await assert.rejects(step(ctx, ops, w, 'PAID', 'TRF-1'), /permission_denied/);
      await assert.rejects(step(ctx, money, w, 'PAID'), /payment_ref_required/);
      await step(ctx, money, w, 'PAID', 'TRF-0001', 'Ask the accountant about tax on this prize');
      await assert.rejects(step(ctx, money, w, 'PAID', 'TRF-0002'), /prize_locked/, 'once');
      const f = await row(ctx, 'select step, amount_minor::int as amount, payment_ref, tax_note is not null as tax from public.prize_fulfilments where winner_id = $1', [w.id]);
      assert.deepEqual(f, { step: 'PAID', amount: 10000000, payment_ref: 'TRF-0001', tax: true });
      assert.deepEqual(await wallets(), before);
      assert.equal((await campaign(ctx, id)).status, 'FULFILLED');
      assert.equal((await rpc(ctx, await person(ctx), "select public.my_prize('buyer') as r")), null, 'someone with no ticket sees nothing afterwards');
      await setDraw(ctx, false);
      await clean(ctx);
    },
  },
];
