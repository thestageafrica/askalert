/** Scenario 582: the draw itself, worked out again from what is published, and giving the prize. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fresh, row, rpc, staff as createAdmin } from '../p44-fixtures.mjs';
import { person, placed, plugOn, referrer, service } from '../p45-fixtures.mjs';
import { agree, bls12_381, boss as makeBoss, campaign, card, clean, liveCampaign, picture, run, save, setDraw, tickets, toEnd } from '../p46-fixtures.mjs';
import { DRAND_CHAIN, DRAND_KEY, drandVerifier } from '../../../supabase/functions/_shared/drand-verify.ts';
import { handlePrizeDetails, readKeys, seal, tendPrizeKeys, unseal } from '../../../supabase/functions/_shared/prize-vault.ts';
import { publicNumber, readRound, runPrizeDraws } from '../../../supabase/functions/_shared/prize-draw.ts';

export const title = 'Prize Draw: two super admins, the public number, the result anyone can check, and the prize';
export const setup = async (ctx) => { await plugOn(ctx); return { boss: await makeBoss(ctx), second: await makeBoss(ctx) }; };

// A real round of the public network. Its number is the SHA-256 of its signature.
const REAL = { round: 1000000, signature: '83ad29e4c409f9470fc2ef02f90214df49e02b441a1a241a82d622d9f608ef98fd8b11a029f1bee9d9e83b45088abe72', randomness: 'b22aad4794f7451896f7a371aa46106fd84d919f3f569acd5b2fddf1d1440af3' };
const sha = (text) => createHash('sha256').update(text).digest('hex');
const drand = drandVerifier(bls12_381);
/** A small drand of our own: rounds signed with a test key, in the same way. */
const TEST_KEY = '11'.repeat(32);
const TEST_PUBLIC = Buffer.from(bls12_381.getPublicKeyForShortSignatures(TEST_KEY)).toString('hex');
const testDrand = drandVerifier(bls12_381, TEST_PUBLIC);
const rounds = new Map();
const fake = (round) => {
  if (!rounds.has(round)) {
    const number = Buffer.alloc(8);
    number.writeBigUInt64BE(BigInt(round));
    const signature = Buffer.from(bls12_381.signShortSignature(createHash('sha256').update(number).digest(), TEST_KEY, { DST: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_' })).toString('hex');
    rounds.set(round, { round, signature, randomness: createHash('sha256').update(Buffer.from(signature, 'hex')).digest('hex') });
  }
  return rounds.get(round);
};
const roundOf = (url) => Number(url.split('/').at(-1));
/** The server job, with the outside world replaced. */
const asServer = (ctx) => async (name, args = {}) => {
  const keys = Object.keys(args);
  try { return { data: await service(ctx, `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, Object.values(args)), error: null }; } catch (error) { return { data: null, error }; }
};
const work = (ctx, { get = async (url) => fake(roundOf(url)), mail = async () => true } = {}) => runPrizeDraws({ rpc: asServer(ctx), get, signed: testDrand, mail });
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
const secrets = { PRIZE_WINNER_KEY: 'a first test key, long enough to be used 1' };
const keysOf = (from = secrets) => readKeys((name) => from[name]);
const vault = async (ctx, who, body, { keys = keysOf(), call = fresh } = {}) => {
  const { body: out } = await handlePrizeDetails(body, {
    userId: who.userId, keys, service: asServer(ctx),
    asCaller: async (name, args) => { try { return { data: await call(ctx, who, `select public.${name}($1, $2) as r`, Object.values(args)), error: null }; } catch (error) { return { data: null, error }; } },
  });
  if (!out.ok) throw new Error(out.code);
  return out.details;
};
const sayYes = (ctx, who, w, d = details, consent = false, more = {}) => vault(ctx, who, { action: 'confirm', winner: w.id, show_name: consent, details: d }, more);
const openAs = (ctx, who, w, reason = 'To arrange delivery', more = {}) => vault(ctx, who, { action: 'open', winner: w.id, reason }, more);
const step = (ctx, who, w, name, ref = null, tax = null) => rpc(ctx, who, 'select public.admin_prize_fulfil($1, $2, $3, $4) as r', [w.id, name, ref, tax]);

export const tests = [
  {
    name: 'the public number is used only when it is for the round, fits its signature, and the servers agree',
    async run() {
      // The key belongs to the chain: the chain's name is the hash of its period, start, key, first seed and name.
      const [period, start] = [Buffer.alloc(4), Buffer.alloc(8)];
      period.writeUInt32BE(3);
      start.writeBigInt64BE(1692803367n);
      assert.equal(createHash('sha256').update(Buffer.concat([period, start, Buffer.from(DRAND_KEY, 'hex'), Buffer.from('f477d5c89f21a17c863a7f937c6a6d15859414d2be09cd448d4279af331c5d3e', 'hex'), Buffer.from('quicknet')])).digest('hex'), DRAND_CHAIN);
      assert.equal(await readRound(REAL, 1000000, drand), REAL.randomness, 'a real one');
      assert.equal(await readRound(REAL, 1000001, drand), null);
      assert.equal(await readRound({ ...REAL, round: 1000001 }, 1000001, drand), null, 'a real signature for another round');
      assert.equal(await readRound({ ...REAL, randomness: 'a'.repeat(64) }, 1000000, drand), null);
      assert.equal(await readRound(null, 1, drand), null);
      // The number fits its signature each time, so only the signature check can refuse these.
      for (const signature of [REAL.signature.replace(/2$/, '3'), REAL.signature.replace(/^83/, 'a3'), 'ab'.repeat(48), fake(1000000).signature]) {
        const made = { round: 1000000, signature, randomness: createHash('sha256').update(Buffer.from(signature, 'hex')).digest('hex') };
        assert.equal(await readRound(made, 1000000, drand), null, 'made up');
      }
      assert.ok(await readRound(fake(5), 5, testDrand) && !(await readRound(fake(5), 5, drand)), 'signed, but not by drand');
      assert.match(readFileSync(new URL('../../../supabase/functions/process-jobs/index.ts', import.meta.url), 'utf8'), /signed: drandVerifier\(bls12_381\)/);
      assert.match(readFileSync(new URL('../../../supabase/functions/process-jobs/deno.json', import.meta.url), 'utf8'), /npm:@noble\/curves@1\.9\.7\//);
      const by = (first, second) => (url) => (url.includes('api.drand') ? first : second);
      const down = () => Promise.reject(new Error('down'));
      assert.equal(await publicNumber(async () => REAL, 1000000, drand), REAL.randomness);
      assert.equal(await publicNumber((url) => (url.includes('api.drand') ? down() : Promise.resolve(REAL)), 1000000, drand), REAL.randomness, 'one server is enough');
      assert.equal(await publicNumber(down, 1000000, drand), null);
      assert.equal(await publicNumber(async (url) => by(REAL, fake(1000000))(url), 1000000, async () => true), null, 'two answers that differ');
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
    name: 'a visitor gets these fields and no other; a draft is not shown, and neither the seed nor the tickets come out early',
    async run(ctx) {
      const FIELDS = ['cancel_reason', 'closes_at', 'drand_round', 'draw', 'ends_at', 'entries_count', 'entries_hash', 'id', 'prize_type', 'seed_commitment', 'starts_at', 'status', 'terms', 'terms_draft', 'terms_version', 'tickets', 'title', 'value_kobo', 'winners'];
      const names = (x) => Object.keys(x).sort();
      const { id } = await closed(ctx, 2);
      const waiting = await shown(ctx, id);
      assert.deepEqual([names(waiting), waiting.draw, waiting.winners], [FIELDS, null, null], 'the seed is not out before the draw');
      await ask(ctx, ctx.boss, id);
      await confirm(ctx, ctx.second, id);
      assert.equal((await shown(ctx, id)).draw, null, 'nor between the two approvals and the draw');
      await work(ctx);
      const p = await shown(ctx, id);
      assert.deepEqual(names(p), FIELDS);
      assert.deepEqual(names(p.draw), ['drand_value', 'reduced', 'run_at', 'seed', 'winning_index', 'winning_ticket']);
      assert.deepEqual(names(p.winners[0]), ['name', 'status', 'ticket']);
      assert.ok(p.tickets.every(Number.isInteger));
      const inList = await shown(ctx, null);
      assert.deepEqual([names(inList), inList.terms, inList.tickets], [FIELDS, null, null], 'the list has no terms and no tickets');
      await clean(ctx);
      const live = await liveCampaign(ctx, ctx.boss);
      const open = await shown(ctx, live);
      assert.deepEqual([names(open), open.tickets, open.draw, open.winners], [FIELDS, null, null, null]);
      await ctx.admin.query('alter table public.prize_campaigns disable trigger prize_keep');
      await ctx.admin.query("update public.prize_campaigns set status = 'DRAFT' where id = $1", [live]);
      await ctx.admin.query('alter table public.prize_campaigns enable trigger prize_keep');
      assert.equal(await shown(ctx, live), undefined, 'a draft is not shown');
      await clean(ctx);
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
      const ops = await createAdmin(ctx, 'admin_operations');
      for (const role of ['admin_support', 'admin_operations', 'admin_finance']) await assert.rejects(openAs(ctx, await createAdmin(ctx, role), w), /permission_denied/);
      await assert.rejects(openAs(ctx, ctx.boss, w, ''), /reason_required/);
      await assert.rejects(openAs(ctx, ctx.boss, w, 'To arrange delivery', { call: rpc }), /fresh_code_required/, 'a code entered just now is needed');
      assert.deepEqual(await openAs(ctx, ctx.boss, w), details, 'what is not needed was not kept');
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
    name: 'the database holds no key: with everything in it, the details cannot be opened; a new key takes over by itself',
    async run(ctx) {
      const { w, who } = await drawn(ctx, 1);
      const none = { keys: [] };
      await assert.rejects(sayYes(ctx, who, w, details, false, none), /key_missing/);
      assert.deepEqual(keysOf({ PRIZE_WINNER_KEY: 'too short' }), []);
      assert.equal((await row(ctx, 'select status from public.prize_winners where id = $1', [w.id])).status, 'NOTIFIED', 'nothing was lost');
      await sayYes(ctx, who, w);
      const kept = () => row(ctx, 'select key_id, sealed from public.prize_winner_details where winner_id = $1', [w.id]);
      const first = await kept();
      assert.equal(first.key_id, 'k1');
      for (const text of [first.sealed, Buffer.from(first.sealed, 'base64').toString('latin1')]) for (const word of ['Ada', '0803', 'Admiralty', secrets.PRIZE_WINNER_KEY]) assert.ok(!text.includes(word));
      // Every text the database holds or can work out, tried as the key.
      const known = [(await row(ctx, 'select value from public.plug_secrets')).value, (await row(ctx, "select public.plug_hash('prize_details', $1) as v", [w.id])).v, first.sealed];
      for (const { t, c } of (await ctx.admin.query("select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and (table_name ~ '^(prize|plug)_' or table_name ~ 'secret|setting|config|key') and data_type in ('text', 'character varying')")).rows) {
        known.push(...(await ctx.admin.query(`select distinct "${c}" as v from public."${t}" where char_length("${c}") >= 16 limit 200`)).rows.map((x) => x.v));
      }
      assert.ok(known.length > 5);
      for (const secret of new Set(known)) assert.equal(await unseal([{ id: 'k1', secret }], 'k1', w.id, first.sealed), null);
      assert.equal((await ctx.admin.query("select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'prize' and prosrc ~ 'pgp_sym|decrypt|PRIZE_WINNER_KEY'")).rows[0].n, 0, 'no function opens or locks anything');
      await assert.rejects(ctx.as({ role: 'authenticated', sub: ctx.boss.userId }, (c) => c.query('select * from public.prize_winner_details')), /permission denied/);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: ctx.boss.userId }, (c) => c.query('select public.service_prize_old_details($1)', ['k2'])), /permission denied/);
      // Moved to another winner, or changed by one letter, it does not open.
      assert.equal(await unseal(keysOf(), 'k1', ctx.boss.userId, first.sealed), null);
      assert.equal(await unseal(keysOf(), 'k1', w.id, `${first.sealed[0] === 'A' ? 'B' : 'A'}${first.sealed.slice(1)}`), null);

      const both = keysOf({ ...secrets, PRIZE_WINNER_KEY_2: 'a second test key, long enough to be used 2' });
      assert.deepEqual(both.map((k) => k.id), ['k2', 'k1']);
      assert.deepEqual(await openAs(ctx, ctx.boss, w, 'Before it is written again', { keys: both }), details, 'the old key still opens it');
      assert.deepEqual(await tendPrizeKeys(asServer(ctx), both), { ready: true, rewritten: 1, unreadable: 0 });
      assert.equal((await kept()).key_id, 'k2');
      assert.deepEqual(await openAs(ctx, ctx.boss, w, 'After the old key is gone', { keys: [both[0]] }), details);
      assert.deepEqual(await tendPrizeKeys(asServer(ctx), both), { ready: true, rewritten: 0, unreadable: 0 });
      await ctx.admin.query("update public.prize_winner_details set key_id = 'k1', sealed = $2 where winner_id = $1", [w.id, await seal({ id: 'k1', secret: 'a key that nobody has any more, long enough' }, w.id, details)]);
      assert.deepEqual(await tendPrizeKeys(asServer(ctx), both), { ready: true, rewritten: 0, unreadable: 1 });
      await assert.rejects(openAs(ctx, ctx.boss, w, 'The key is gone', { keys: both }), /cannot_open/);
    },
  },
  {
    name: 'no draw goes live while the server has no key, or stopped reporting it',
    async run(ctx) {
      const id = await liveCampaign(ctx, ctx.boss, { eligible_mode: 'vendor', prize_type: 'VOUCHER' });
      const ready = async () => { const s = await rpc(ctx, ctx.boss, 'select public.admin_prize_campaigns() as r'); return [s.key.ready, s.campaigns.find((c) => c.id === id).checks.key]; };
      assert.deepEqual(await ready(), [true, true]);
      assert.deepEqual(await tendPrizeKeys(asServer(ctx), []), { ready: false, rewritten: 0, unreadable: 0 });
      assert.deepEqual(await ready(), [false, false]);
      await rpc(ctx, ctx.boss, "select public.admin_prize_cancel($1, 'Only a test draw') as r", [id]);
      const next = await save(ctx, ctx.boss, { eligible_mode: 'vendor' });
      await assert.rejects(rpc(ctx, ctx.boss, "select public.admin_prize_go_live($1, 'Everything is ready') as r", [next]), /not_ready: .*key/);
      await tendPrizeKeys(asServer(ctx), keysOf());
      assert.deepEqual((await ready())[0], true);
      await ctx.admin.query("update public.prize_key_state set seen_at = seen_at - interval '61 minutes'");
      assert.deepEqual((await ready())[0], false);
      await rpc(ctx, ctx.boss, "select public.admin_prize_cancel($1, 'Only a test draw') as r", [next]);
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
      assert.deepEqual(await openAs(ctx, ctx.boss, w, 'To pay the prize'), { name: 'Ada Winner', bank: 'Test Bank', account: '0123456789' });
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
