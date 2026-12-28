import assert from 'node:assert/strict';
import { pickPhotos, toOutgoing } from '../../../apps/web/src/lib/chat/chat-flow.ts';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'Message box: a photo that is picked and removed is never uploaded; what is sent keeps its order';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

const photo = (name, type = 'image/jpeg', size = 1000) => ({ name, type, size, bytes: FILES.jpg() });
const stored = async (c) => (await c.admin.query("select count(*)::int as n from storage.objects where bucket_id = 'chat-media' and name like $1", [`${c.conversationId}%`])).rows[0].n;

export const tests = [
  {
    name: 'only what is left in the box goes up',
    async run(c) {
      const before = [await stored(c), (await c.admin.query('select count(*)::int as n from public.chat_attachments where conversation_id = $1', [c.conversationId])).rows[0].n];
      const { photos } = pickPhotos([], [photo('keep'), photo('remove')]);
      assert.deepEqual([await stored(c), before[0]], [before[0], before[0]], 'picking uploads nothing');
      const left = photos.filter((p) => p.name !== 'remove');
      let n = 0;
      const items = toOutgoing('the leak', left, () => `o${(n += 1)}`);
      assert.deepEqual(items.map((i) => [i.text, i.photo.name]), [['the leak', 'keep']]);
      for (const item of items) await c.fromApp('buyer', { caption: item.text, bytes: item.photo.bytes, type: item.photo.type });
      const rows = await c.rows();
      assert.equal(rows.length - before[1], 1);
    },
  },
  {
    name: 'files that are not photos, too big or too many are left out with a reason',
    async run() {
      assert.match(pickPhotos([], [photo('a', 'application/pdf')]).problem, /JPEG, PNG or WebP/);
      assert.match(pickPhotos([], [photo('a', 'image/png', 20 * 1024 * 1024)]).problem, /too large/);
      const five = pickPhotos([], ['1', '2', '3', '4', '5'].map((x) => photo(x)));
      assert.equal(five.photos.length, 4);
      assert.match(five.problem, /4 photos/);
    },
  },
];
