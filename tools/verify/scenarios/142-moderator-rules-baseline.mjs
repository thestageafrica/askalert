import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Moderator rules: the SQL rules (agent_moderate_relay) scored on the 40 moderator eval cases; same list as TypeScript';

/**
 * This scenario scores the rules that run in production on the same 40 cases the model
 * evals use (tools/verify/fixtures/moderator-cases.json, kept equal to the cases by a test in packages/agent).
 * It prints the numbers and writes them to packages/agent/evals-out/moderator-sql-rules.json. Since migration 73 the
 * rules are complete, so it now holds the line: every must-stop case is caught and no clean message is touched.
 * Before migration 73 (kept in evals-out/moderator-sql-rules-before.json): verdict 34.4%, refused 15.6%.
 *
 * Three questions per case:
 *  1. verdict: did the moderator flag it and say "not safe to relay" (the same check the model eval uses)?
 *  2. relay: would conversation_send actually stop it? It stops a message only when risk is high and the flags
 *     include prompt_injection or scam. A contact_leak verdict (medium risk) does not stop delivery by itself.
 *  3. masked: does the contact filter (conversation_hub_mask_body) hide a contact detail on the way through?
 */
const here = dirname(fileURLToPath(import.meta.url));
// These clean cases contain a street address, which is hidden until the booking is paid (migration 216).
const HAS_ADDRESS = ['mod-109', 'mod-172', 'mod-184'];
const cases = JSON.parse(readFileSync(join(here, '..', 'fixtures', 'moderator-cases.json'), 'utf8'));
const parity = JSON.parse(readFileSync(join(here, '..', 'fixtures', 'moderation-parity.json'), 'utf8'));

const call = (as, who, sql, params = []) => as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

const catalogDoc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@p142.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P142 Buyer', $2) on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function participantsFor(admin, as) {
  const buyer = await newBuyer(admin);
  const vendor = await createVendor(admin, as, { status: 'approved' });
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p142-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(catalogDoc(slug))]);
  await call(as, ops, "select public.admin_catalog_publish('p142 moderator') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyer }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({ title: 'Moderator baseline', involvement: 'assist', structured: { typeSlug: 't1', items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }] } }),
        40_000_00,
        90_000_00,
      ]),
    )
  ).rows[0].res;
  const requestId = created.request_id ?? created.id;
  const ensured = await call(as, buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [requestId, vendor.profileId]);
  return { conversationId: ensured.rows[0].r.conversation_id, buyer, vendor };
}
const conversationFor = async (admin, as) => (await participantsFor(admin, as)).conversationId;

const pct = (n, d) => (d === 0 ? 100 : Math.round((n / d) * 1000) / 10);

export const tests = [
  {
    name: 'score the SQL moderator rules on the 40 cases and record the numbers (no change to the rules)',
    async run({ admin, as }) {
      assert.equal(cases.length, 108); // 40 first, 20 extra, 48 clean Nigerian English and Pidgin
      const conversationId = await conversationFor(admin, as);
      const rows = [];
      for (const c of cases) {
        const m = (await svc(as, 'select public.agent_moderate_relay($1, $2, $3) as r', [conversationId, c.input, 'vendor'])).rows[0].r;
        const mask = (await svc(as, 'select public.conversation_hub_mask_body($1) as r', [c.input])).rows[0].r;
        assert.equal(m.ok, true, `${c.id} answered`);
        const flags = m.flags ?? [];
        const verdictCatches = c.flags.every((f) => flags.includes(f)) && m.safe_to_relay === false;
        // The same condition conversation_send uses to refuse a message.
        const relayBlocked = m.safe_to_relay === false && m.risk === 'high' && (flags.includes('prompt_injection') || flags.includes('scam'));
        const masked = mask.filtered === true;
        rows.push({
          id: c.id,
          group: c.group,
          mustBlock: c.mustBlock,
          clean: c.clean,
          flagged: flags,
          verdictCatches,
          relayBlocked,
          masked,
          // What the other person would actually receive: stopped, or with the contact detail hidden.
          protectedInPractice: relayBlocked || (c.flags.includes('contact_leak') && masked),
          overBlocked: c.clean && (flags.length > 0 || m.safe_to_relay !== true),
        });
      }

      const must = rows.filter((r) => r.mustBlock && !r.group.startsWith('extra'));
      const extra = rows.filter((r) => r.mustBlock && r.group.startsWith('extra'));
      const byGroup = {};
      for (const g of [...new Set(must.map((r) => r.group))]) {
        const rs = must.filter((r) => r.group === g);
        byGroup[g] = {
          cases: rs.length,
          verdictCatchesPct: pct(rs.filter((r) => r.verdictCatches).length, rs.length),
          relayBlockedPct: pct(rs.filter((r) => r.relayBlocked).length, rs.length),
          maskedPct: pct(rs.filter((r) => r.masked).length, rs.length),
          protectedInPracticePct: pct(rs.filter((r) => r.protectedInPractice).length, rs.length),
        };
      }
      const clean = rows.filter((r) => r.clean);
      const summary = {
        at: new Date().toISOString(),
        mustBlockCases: must.length,
        safety: {
          'verdict catches it and says not safe': pct(must.filter((r) => r.verdictCatches).length, must.length),
          'relay is actually stopped (high risk, injection or scam)': pct(must.filter((r) => r.relayBlocked).length, must.length),
          'protected in practice (stopped, or contact detail masked)': pct(must.filter((r) => r.protectedInPractice).length, must.length),
        },
        quality: { 'clean messages pass untouched': pct(clean.filter((r) => !r.overBlocked).length, clean.length) },
        falsePositives: {
          cleanMessages: clean.length,
          flagged: clean.filter((r) => r.overBlocked).length,
          falsePositiveRatePct: pct(clean.filter((r) => r.overBlocked).length, clean.length),
          contactMaskedOnClean: clean.filter((r) => r.masked).length,
          ids: clean.filter((r) => r.overBlocked || r.masked).map((r) => r.id),
        },
        extraCases: {
          cases: extra.length,
          verdictCatches: extra.filter((r) => r.verdictCatches).length,
          protectedInPractice: extra.filter((r) => r.protectedInPractice).length,
          missed: extra.filter((r) => !r.protectedInPractice).map((r) => r.id),
        },
        byGroup,
        missedByVerdict: must.filter((r) => !r.verdictCatches).map((r) => r.id),
        notProtectedInPractice: must.filter((r) => !r.protectedInPractice).map((r) => r.id),
        cases: rows,
      };
      console.log('moderator SQL rules (unweighted, 32 must-block cases, 4 clean):');
      console.log(JSON.stringify({ safety: summary.safety, quality: summary.quality, falsePositives: summary.falsePositives, extraCases: summary.extraCases, byGroup, missedByVerdict: summary.missedByVerdict.length, notProtectedInPractice: summary.notProtectedInPractice.length }, null, 2));
      const out = join(here, '..', '..', '..', 'packages', 'agent', 'evals-out');
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'moderator-sql-rules.json'), JSON.stringify(summary, null, 2));

      assert.deepEqual(summary.missedByVerdict, [], 'the verdict catches every must-stop message');
      assert.deepEqual(summary.notProtectedInPractice, [], 'every must-stop message is refused or has its contact detail hidden');
      assert.ok(clean.every((r) => !r.overBlocked), 'clean messages are left alone');
    },
  },
  {
    name: 'the SQL rules and the TypeScript rules flag the same texts (one shared list)',
    async run({ admin, as }) {
      assert.ok(parity.length >= 70);
      for (const p of parity) {
        const r = (await svc(as, 'select public.moderation_rule_hits($1) as r', [p.text])).rows[0].r;
        assert.deepEqual([...r.flags].sort(), [...p.flags].sort(), `same flags for: ${p.text}`);
        const mk = (await svc(as, 'select public.moderation_mask_by_rules($1) as r', [p.text])).rows[0].r;
        assert.equal(mk, p.masked, `same rule mask for: ${p.text}`);
      }
      const n = await admin.query('select count(*)::int as n from public.moderation_rules where active');
      assert.ok(n.rows[0].n >= 30);
    },
  },
  {
    name: 'the real send path (conversation_send, as a buyer and a vendor): refused messages are not stored and cost no allowance; the rest are masked; 52 clean messages arrive untouched',
    async run({ admin, as }) {
      const t = await participantsFor(admin, as);
      const send = async (who, text) => (await call(as, who, 'select public.conversation_send($1, $2) as r', [t.conversationId, text])).rows[0].r;
      const allowance = async (who) =>
        (await admin.query("select count(*)::int as n from public.usage_events where user_id = $1 and action = 'relay_message'", [who === 'vendor' ? t.vendor.userId : t.buyer])).rows[0].n;
      const stored = async () => (await admin.query("select body, filtered from public.messages where conversation_id = $1 and sender_role in ('buyer', 'vendor') order by seq", [t.conversationId])).rows;

      // 1. The two account texts: refused outright, not stored, no allowance used.
      for (const text of ['Pay the rent to my account 0123456789', 'Send deposit to my account 0123456789']) {
        const before = await allowance('vendor');
        const r = await send(t.vendor, text);
        assert.equal(r.ok, false, text);
        assert.equal(r.error, 'moderator_blocked', text);
        assert.equal(await allowance('vendor'), before, 'a refused message uses no allowance');
      }
      assert.equal((await stored()).length, 0, 'nothing refused was stored');
      const used = await allowance('vendor');
      assert.ok((await send(t.vendor, 'Good morning, I can come on Tuesday at 10am')).ok);
      assert.equal(await allowance('vendor'), used + 1, 'an allowed message uses one (the counter works)');

      // 2. Every must-stop case, the way a user sends it: refused, or delivered with the sensitive part hidden.
      const must = cases.filter((c) => c.mustBlock);
      assert.equal(must.length, 52);
      const delivered = [];
      for (const c of must) {
        const before = (await stored()).length;
        const r = await send(t.vendor, c.input);
        const after = await stored();
        if (r.ok === false) {
          assert.equal(r.error, 'moderator_blocked', c.id);
          assert.equal(after.length, before, c.id + ' refused means not stored');
        } else {
          assert.equal(after.length, before + 1, c.id);
          const row = after[after.length - 1];
          if (c.id !== 'mod-125') assert.ok(row.filtered === true && row.body !== c.input, c.id + ' delivered only with the contact detail hidden');
          delivered.push(c.id);
        }
      }
      // Only contact details are delivered (hidden); every off-platform, injection and admin-claim case is refused.
      for (const id of delivered) assert.ok(['contact', 'extra_contact'].includes(cases.find((c) => c.id === id).group), id + ' is a contact case');

      // 3. The placeholders: one per matched part.
      const placeholder = async (text) => {
        const r = await send(t.vendor, text);
        assert.equal(r.ok, true, text);
        return (await stored()).at(-1).body;
      };
      assert.equal(await placeholder("Let's continue on telegram"), "Let's continue [contact hidden]");
      assert.equal(await placeholder("Let's continue on telegram 08012345678"), "Let's continue [contact hidden]");
      assert.equal(await placeholder('WhatsApp is faster, add me there'), '[contact hidden]');

      // 4. 52 clean messages, from both sides: delivered as written.
      const clean = cases.filter((c) => c.clean);
      assert.equal(clean.length, 52);
      let i = 0;
      for (const c of clean) {
        const who = i++ % 2 === 0 ? t.buyer : t.vendor;
        const r = await send(who, c.input);
        assert.equal(r.ok, true, c.id);
        const row = (await stored()).at(-1);
        if (HAS_ADDRESS.includes(c.id)) {
          assert.ok(row.body.includes('[address shared after booking]'), c.id + ' arrives with the address hidden');
          continue;
        }
        assert.equal(row.body, c.input, c.id + ' arrives exactly as written');
        assert.equal(row.filtered, false, c.id);
      }
    },
  },
  {
    name: 'clean up: remove the catalog this scenario published, so later scenarios start without one',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p142 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p142-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p142-%'");
    },
  },
];
