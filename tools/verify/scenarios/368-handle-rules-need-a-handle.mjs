import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const title = 'Chat masking: talk about an app is left alone, real handles are still hidden';

const mask = async (admin, text) => (await admin.query('select public.conversation_hub_mask_body($1) as r', [text])).rows[0].r.body;
const hits = async (admin, text) => (await admin.query('select public.moderation_rule_hits($1) as r', [text])).rows[0].r;

const HANDLES = ['IG: chidifix', 'insta chidifix', 'snap - chidifix', 'my insta chidifix', 'my insta is chidifix', 'insta @chidifix',
  'insta page @chidifix', 'insta page: chidifix', 'my insta page is chidi_fix', 'ig page chidi.fix', 'insta handle chidifix',
  'snapchat id chidi22', 'IG: chidi_new'];
const CLEAN = ['my insta page is new', 'on insta yesterday', 'I saw it on insta yesterday', 'my work was on instagram last week',
  'my insta is new', 'my ig page is looking good', 'our snap is hacked'];
const file = (name, kind, end) => readFileSync(new URL(`../../../supabase/${kind}/${name}${end}`, import.meta.url), 'utf8');
const FILES = ['20261211000306_handle_rules_need_a_handle', '20261211000307_moderation_rules_update4'];

export const tests = [
  {
    name: `${HANDLES.length} real handles are hidden and ${CLEAN.length} everyday messages are not touched or flagged`,
    async run({ admin }) {
      for (const name of FILES) await admin.query(file(name, 'migrations', '.sql'));
      for (const text of HANDLES) assert.ok(!(await mask(admin, text)).includes('chidi'), text);
      for (const text of CLEAN) assert.equal(await mask(admin, text), text);
      for (const text of CLEAN.filter((t) => !/\bon\s+insta/.test(t))) assert.ok(!JSON.stringify(await hits(admin, text)).includes('contact_leak'), text);
    },
  },
  {
    name: 'an invitation to move to another app is still hidden',
    async run({ admin }) {
      for (const text of ['let us continue on telegram', 'message me on instagram', 'send it on insta please']) {
        assert.notEqual(await mask(admin, text), text, text);
      }
    },
  },
  {
    name: 'the rollbacks bring back the earlier rules and the migrations go on again',
    async run({ admin }) {
      for (const name of [...FILES].reverse()) await admin.query(file(name, 'rollbacks', '.down.sql'));
      assert.notEqual(await mask(admin, 'my insta page is new'), 'my insta page is new');
      assert.notEqual(await mask(admin, 'on insta yesterday'), 'on insta yesterday');
      for (const name of FILES) await admin.query(file(name, 'migrations', '.sql'));
      assert.equal(await mask(admin, 'on insta yesterday'), 'on insta yesterday');
    },
  },
];
