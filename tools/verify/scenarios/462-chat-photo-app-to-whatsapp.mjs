import assert from 'node:assert/strict';
import { NOTICE, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'A photo sent in the app reaches the other side: in both app chats, and on WhatsApp as a notice with a link';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

export const tests = [['buyer', 'vendor'], ['vendor', 'buyer']].map(([from, to]) => ({
  name: `${from} to ${to}: nothing is announced while it is checked; then one notice with a link, and both see it`,
  async run(c) {
    const { row } = await c.fromApp(from);
    const before = (await c.inbox(to)).length;
    assert.equal(row.status, 'scanning');
    assert.equal((await c.inbox(to)).some((m) => NOTICE.test(m.payload.body ?? '')), false, 'not before the checks');
    assert.deepEqual([(await c.seen(from, row.id)).file.path, (await c.seen(to, row.id)).file.path], [row.storage_path, null]);
    assert.equal(await c.check(row.id), 'clean');
    const notices = (await c.inbox(to)).slice(before);
    assert.equal(notices.length, 1);
    assert.match(notices[0].payload.body, NOTICE);
    assert.equal(notices[0].key, `relay:media:${row.message_id}`);
    assert.equal(notices[0].payload.storagePath, undefined, 'the picture itself is not sent on WhatsApp');
    for (const side of [from, to]) assert.equal((await c.seen(side, row.id)).file.path, row.storage_path);
    assert.equal(await c.canOpen(to, row.storage_path), true);
    assert.equal(await c.check(row.id), 'skipped');
    assert.equal((await c.inbox(to)).length, before + 1, 'a second check says nothing again');
  },
}));
