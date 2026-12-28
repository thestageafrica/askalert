import assert from 'node:assert/strict';
import { FILES, NOTICE, mediaChat } from '../chat-media-fixtures.mjs';
import { one, staff } from '../p38-fixtures.mjs';

export const title = 'Before payment a photo with a QR code waits for staff, who approve or refuse it; after payment it goes through and is counted';

export async function setup(ctx) {
  const c = await mediaChat(ctx);
  return { ...c, support: await staff(ctx, 'admin_support') };
}
export const teardown = (c) => c.close();

const decide = (c, id, ...rest) => one(c, c.support, 'select public.admin_media_decide($1, $2, $3) as r', [id, ...rest, ...Array(2 - rest.length).fill(null)]);
const queue = async (c, who = c.support) => one(c, who, 'select public.admin_media_queue() as r', []);

export const tests = [
  {
    name: 'a QR code, or a QR check that did not run, sends it to staff; the sender still reads "being checked"',
    async run(c) {
      for (const [qr, reason] of [[true, 'qr'], [null, 'qr_not_checked']]) {
        const { row } = await c.fromPhone('vendor', FILES.jpg());
        const told = (await c.inbox('vendor')).length;
        assert.equal(await c.check(row.id, { qr }), 'review');
        const item = (await queue(c)).find((q) => q.id === row.id);
        assert.deepEqual([item.reason, item.status, item.from, item.source, item.place], [reason, 'review', 'vendor', 'whatsapp', 'chat']);
        assert.equal((await c.inbox('vendor')).length, told);
        assert.equal((await c.seen('vendor', row.id)).file.status, 'review');
        const other = (await c.seen('buyer', row.id)).file;
        assert.deepEqual([other.path, other.reason, await c.canOpen('buyer', row.storage_path)], [null, null, false]);
      }
    },
  },
  {
    name: 'approve delivers it; refuse tells the sender a plain reason; a second decision is turned away',
    async run(c) {
      // Other scenarios leave photos in the same list, so only this chat's count.
      const mine = new Set((await c.rows()).map((r) => r.id));
      const [first, second] = (await queue(c)).map((q) => q.id).filter((id) => mine.has(id));
      await decide(c, first, 'approve');
      assert.match((await c.inbox('buyer')).at(-1).payload.body, NOTICE);
      assert.equal(await c.canOpen('buyer', (await c.row(first)).storage_path), true);
      await assert.rejects(() => decide(c, second, 'refuse'), /reason_required/);
      const before = (await c.inbox('buyer')).length;
      await decide(c, second, 'refuse', 'contact_details');
      assert.equal((await c.inbox('vendor')).at(-1).payload.body, 'Your photo was not accepted: it shows contact or payment details.');
      assert.equal((await c.inbox('buyer')).length, before);
      await assert.rejects(() => decide(c, second, 'approve'), /already_decided/);
      const log = (await c.admin.query("select action, payload from public.audit_log where record_id = any($1) order by created_at", [[first, second]])).rows;
      assert.deepEqual(log.map((l) => l.action).sort(), ['chat_media_approve', 'chat_media_refuse']);
    },
  },
  {
    name: 'nobody approves what the virus scanner has not passed; it can be checked again',
    async run(c) {
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      await c.check(row.id, { safe: null });
      await assert.rejects(() => decide(c, row.id, 'approve'), /not_scanned/);
      await decide(c, row.id, 'rescan');
      assert.equal((await c.row(row.id)).status, 'scanning');
      assert.equal(await c.check(row.id), 'clean');
    },
  },
  {
    name: 'only support, operations and super admins see the list or decide; the full photo needs a reason, which is kept',
    async run(c) {
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      await c.check(row.id, { qr: true });
      for (const who of [await staff(c, 'admin_readonly'), await staff(c, 'admin_finance'), c.user.buyer]) {
        await assert.rejects(() => queue(c, who), /permission_denied/);
        await assert.rejects(() => one(c, who, "select public.admin_media_decide($1, 'approve') as r", [row.id]), /permission_denied/);
        await assert.rejects(() => one(c, who, "select public.admin_open_media_original($1, 'a good long reason') as r", [row.id]), /permission_denied/);
      }
      const opens = async () => (await c.as({ role: 'authenticated', sub: c.support.userId, aal: 'aal2' }, (x) =>
        x.query("select 1 from storage.objects where bucket_id = 'chat-media' and name = $1", [row.storage_path]))).rowCount;
      assert.equal(await opens(), 0);
      await assert.rejects(() => one(c, c.support, "select public.admin_open_media_original($1, 'why') as r", [row.id]), /reason_required/);
      assert.equal((await one(c, c.support, "select public.admin_open_media_original($1, 'check the QR code') as r", [row.id])).path, row.storage_path);
      assert.equal(await opens(), 1);
      const kept = (await c.admin.query("select payload from public.audit_log where action = 'chat_media_original_opened' and record_id = $1", [row.id])).rows;
      assert.deepEqual(kept.map((k) => k.payload), [{ kind: 'image', reason: 'check the QR code' }]);
      await c.admin.query("update public.staff_media_opens set opened_at = opened_at - interval '16 minutes'");
      assert.equal(await opens(), 0, 'for fifteen minutes');
    },
  },
  {
    name: 'after payment a QR code does not stop a photo, and is counted',
    async run(c) {
      await c.pay();
      const { row } = await c.fromPhone('vendor', FILES.jpg());
      assert.equal(await c.check(row.id, { qr: true }), 'clean');
      assert.equal((await c.row(row.id)).has_qr, true);
    },
  },
];
