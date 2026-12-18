import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'Lead alert: the open-window alert says when the buyer first asked for an inspection; the closed-window template is unchanged';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');

async function alertBody(admin, w, attrs, payloadExtra = {}) {
  await admin.query(
    "update public.requests set need_payload = jsonb_set(coalesce(need_payload, '{}'::jsonb), '{structured}', jsonb_build_object('attributes', $2::jsonb)) where id = $1",
    [w.requestId, JSON.stringify(attrs)]);
  const key = `vendor-lead:${w.leadId}:${randomUUID()}`;
  await admin.query(
    "insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3::jsonb, 'queued')",
    [w.identityId, key, JSON.stringify({ channel: 'whatsapp', kind: 'interactive_buttons', body: 'New lead: Generator repair in Lekki.\nRef: lead:abc', leadId: w.leadId, ...payloadExtra })]);
  return (await admin.query('select payload from public.whatsapp_outbox where idempotency_key = $1', [key])).rows[0].payload;
}
const cleanup = async (admin) => {
  await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
};

export const tests = [
  {
    name: 'an inspection request with a date and time adds the one line to the open-window alert',
    async run({ admin, as }) {
      await admin.query(read('migrations', '20261211000102_lead_alert_inspection_line.sql'));
      const w = await world(admin, as);
      const p = await alertBody(admin, w, { inspection_requested: 'true', inspection_date: '2026-12-20', inspection_time: '10:00' });
      assert.equal(p.body, 'New lead: Generator repair in Lekki.\nInspection first requested, preferred Sun, 20 Dec 2026, 10:00');
      assert.ok(!/Ref:/.test(p.body));
      const dateOnly = await alertBody(admin, w, { inspection_requested: 'true', inspection_date: '2026-12-20' });
      assert.match(dateOnly.body, /\nInspection first requested, preferred Sun, 20 Dec 2026$/);
      const noDate = await alertBody(admin, w, { inspection_requested: 'true' });
      assert.match(noDate.body, /\nInspection first requested$/);
      await cleanup(admin);
    },
  },
  {
    name: 'no inspection request, or one that was declined: no line; the closed-window template is left as it was',
    async run({ admin, as }) {
      const w = await world(admin, as);
      assert.ok(!/Inspection/.test((await alertBody(admin, w, { inspection_requested: 'false', inspection_date: '2026-12-20' })).body));
      assert.ok(!/Inspection/.test((await alertBody(admin, w, {})).body));
      const template = await alertBody(admin, w, { inspection_requested: 'true', inspection_date: '2026-12-20' },
        { kind: 'template', templateName: 'askalert_vendor_lead', templateValues: { lead_ref: 'x', service: 's', quantity_text: 'q', location: 'l' } });
      assert.equal(template.kind, 'template');
      assert.ok(!/Inspection/.test(JSON.stringify(template)), 'the template carries no inspection text');
      assert.deepEqual(Object.keys(template.templateValues).sort(), ['lead_ref', 'location', 'quantity_text', 'service']);
      await cleanup(admin);
    },
  },
  {
    name: 'migration 102 rolls back to the migration 99 shape and applies again',
    async run({ admin, as }) {
      const w = await world(admin, as);
      await admin.query(read('rollbacks', '20261211000102_lead_alert_inspection_line.down.sql'));
      assert.ok(!/Inspection/.test((await alertBody(admin, w, { inspection_requested: 'true', inspection_date: '2026-12-20' })).body));
      await admin.query(read('migrations', '20261211000102_lead_alert_inspection_line.sql'));
      assert.match((await alertBody(admin, w, { inspection_requested: 'true', inspection_date: '2026-12-20' })).body, /Inspection first requested/);
      await cleanup(admin);
    },
  },
];
