import assert from 'node:assert/strict';
import { FILES, mediaChat } from '../chat-media-fixtures.mjs';

export const title = 'A voice note from a free plan: a polite answer, nothing downloaded, stored, written down or charged';

export const setup = (ctx) => mediaChat(ctx, { buyerPlan: 'plan_buyer_free', vendorPlan: 'plan_vendor_free' });
export const teardown = (c) => c.close();

export const tests = ['buyer', 'vendor'].map((side) => ({
  name: `${side} on a free plan`,
  async run(c) {
    const used = await c.used(side);
    const { row, text } = await c.fromPhone(side, FILES.ogg(5), { mime: 'audio/ogg' });
    assert.equal(text, 'Voice notes are part of paid plans. Please type your message instead.');
    assert.deepEqual([row, c.downloads(), c.files.size, await c.used(side)], [null, 0, 0, used]);
  },
}));
