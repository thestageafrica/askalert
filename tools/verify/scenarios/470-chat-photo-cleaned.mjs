import assert from 'node:assert/strict';
import { FILES, hasPlace, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'Location and camera data is taken out of every photo, WebP included, from the app and from WhatsApp';

export const setup = (ctx) => mediaChat(ctx);
export const teardown = (c) => c.close();

export const tests = [['jpg', 'image/jpeg'], ['webp', 'image/webp']].map(([kind, mime]) => ({
  name: kind,
  async run(c) {
    assert.equal(hasPlace(FILES[kind]()), true, 'the test file has a place in it');
    const phone = await c.fromPhone('vendor', FILES[kind](), { mime });
    assert.equal(hasPlace(c.files.get(phone.row.storage_path)), false, 'taken out before it is stored');
    assert.equal(phone.row.mime_type, mime);
    const app = await c.fromApp('vendor', { bytes: FILES[kind](), type: mime });
    assert.equal(await c.check(app.row.id), 'clean');
    assert.equal(hasPlace(c.files.get(app.row.storage_path)), false, 'taken out before the other side can open it');
  },
}));
