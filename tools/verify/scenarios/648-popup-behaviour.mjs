/** Scenario 648: how an announcement popup behaves (migration 563). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person } from '../p45-fixtures.mjs';

export const title = 'Popups: how many times, how far apart, when they stop, which goes first; old ones keep the old rule';
export const ownDatabase = true;

const save = (ctx, more = {}) => rpc(ctx, ctx.boss, 'select public.admin_save_announcement(null, $1) as r', [JSON.stringify({ title: 'Read this', body: 'A short text.', kinds: ['popup'], category: 'service', audience: { who: 'everyone' }, link: 'plug', button: 'Read it', ...more })]);
const act = (ctx, id, what) => rpc(ctx, ctx.boss, 'select public.admin_announcement_act($1, $2) as r', [id, what]);
const sent = async (ctx, more) => { const id = await save(ctx, more); await act(ctx, id, 'send'); return id; };
const popup = async (ctx, who) => (await rpc(ctx, who, "select public.my_announcements('buyer') as r")).popup;
const tap = (ctx, who, id, what) => rpc(ctx, who, 'select public.announcement_tap($1, $2) as r', [id, what]);
/** Moves everything this person saw back in time. */
const later = async (ctx, who, minutes) => {
  await ctx.admin.query('update public.announcement_shows set last_at = last_at - make_interval(mins => $2) where user_id = $1', [who.userId, minutes]);
  await ctx.admin.query('update public.announcement_people set popup_at = popup_at - make_interval(mins => $2) where user_id = $1', [who.userId, minutes]);
};
const clear = async (ctx) => { await ctx.admin.query('delete from public.announcements'); await ctx.admin.query('delete from public.announcement_people'); };
const OWN = { pop_times: 3, pop_gap_minutes: 60, pop_stop: true, pop_home: true, pop_priority: 0, pop_type: null };

export async function setup(ctx) {
  await ctx.admin.query("update public.feature_switches set enabled = true where key in ('announcements_enabled', 'blog_enabled')");
  return { boss: await createAdmin(ctx.admin, 'admin_super') };
}

export const tests = [
  {
    name: 'three times, an hour apart, and "Not now" does not end it; the numbers count a person once',
    async run(ctx) {
      const who = await person(ctx);
      const id = await sent(ctx, OWN);
      for (let i = 1; i <= 3; i += 1) {
        const card = await popup(ctx, who);
        assert.deepEqual([card?.id, card?.type, card?.home, card?.gap], [id, 'update', true, 60], `show ${i}`);
        await tap(ctx, who, id, 'popup');
        await tap(ctx, who, id, 'popup');
        await tap(ctx, who, id, 'popup_closed');
        assert.equal((await row(ctx, 'select shows from public.announcement_shows where user_id = $1', [who.userId])).shows, i, 'two tabs count once');
        await later(ctx, who, 50);
        assert.equal(await popup(ctx, who), null, 'too soon');
        await later(ctx, who, 11);
      }
      assert.equal(await popup(ctx, who), null, 'three is enough');
      const a = await row(ctx, 'select seen, dismissed, clicked from public.announcements where id = $1', [id]);
      assert.deepEqual([a.seen, a.dismissed, a.clicked], [1, 1, 0]);
      await clear(ctx);
    },
  },
  {
    name: 'a tap on the button ends it, unless staff said no; "until they close it" ends at the close',
    async run(ctx) {
      for (const [more, what, comesBack] of [[{}, 'clicked', false], [{ pop_stop: false }, 'clicked', true], [{ pop_times: 0 }, 'popup_closed', false], [{ pop_times: 0 }, null, true]]) {
        const who = await person(ctx);
        const id = await sent(ctx, { ...OWN, ...more });
        await tap(ctx, who, id, 'popup');
        if (what) await tap(ctx, who, id, what);
        await later(ctx, who, 61);
        assert.equal((await popup(ctx, who))?.id ?? null, comesBack ? id : null, JSON.stringify([more, what]));
        await clear(ctx);
      }
    },
  },
  {
    name: 'an announcement without the new choices shows once and keeps the days between popups',
    async run(ctx) {
      const who = await person(ctx);
      const first = await sent(ctx, {});
      const card = await popup(ctx, who);
      assert.deepEqual([card.id, card.gap, card.home], [first, null, false]);
      await tap(ctx, who, first, 'popup');
      await tap(ctx, who, first, 'popup_closed');
      assert.equal((await row(ctx, 'select count(*)::int as n from public.announcement_shows')).n, 0);
      assert.equal((await row(ctx, 'select dismissed from public.announcements where id = $1', [first])).dismissed, 1);
      const second = await sent(ctx, { title: 'Another' });
      await later(ctx, who, 2 * 24 * 60);
      assert.equal(await popup(ctx, who), null);
      await later(ctx, who, 25 * 60);
      assert.equal((await popup(ctx, who)).id, second);
      await clear(ctx);
    },
  },
  {
    name: 'one at a time, the more important one first, and the other only after 15 minutes',
    async run(ctx) {
      const who = await person(ctx);
      const high = await sent(ctx, { ...OWN, title: 'First', pop_priority: 2 });
      const low = await sent(ctx, { ...OWN, title: 'Second' });
      assert.equal((await popup(ctx, who)).id, high);
      await tap(ctx, who, high, 'popup');
      assert.equal(await popup(ctx, who), null);
      await later(ctx, who, 16);
      assert.equal((await popup(ctx, who)).id, low);
      await clear(ctx);
    },
  },
  {
    name: 'a post brings its own cover and icon; a picture or a type staff chose wins',
    async run(ctx) {
      const who = await person(ctx);
      await ctx.admin.query("insert into public.posts (slug, title, cover, cover_alt, status, published_at) values ('first-post', 'First', 'blog/a.webp', 'A market', 'published', now() - interval '1 hour'), ('hidden-post', 'Hidden', 'blog/b.webp', 'A shop', 'draft', null)");
      await sent(ctx, { ...OWN, link: 'blog:first-post' });
      let card = await popup(ctx, who);
      assert.deepEqual([card.type, card.image, card.alt], ['post', 'blog/a.webp', 'A market']);
      await clear(ctx);
      await sent(ctx, { ...OWN, link: 'blog:hidden-post', pop_type: 'security' });
      card = await popup(ctx, who);
      assert.deepEqual([card.type, card.image, card.alt], ['security', null, '']);
      await clear(ctx);
    },
  },
  {
    name: 'wrong values are refused, they are dropped when there is no popup, a test starts from nothing, and the table is closed',
    async run(ctx) {
      for (const bad of [{ pop_times: 11 }, { pop_times: -1 }, { pop_gap_minutes: 14 }, { pop_gap_minutes: 99999 }, { pop_gap_minutes: 1.5 }, { pop_type: 'party' }, { pop_priority: 3 }]) await assert.rejects(save(ctx, { ...OWN, ...bad }), /popup_invalid/, JSON.stringify(bad));
      const plain = await row(ctx, 'select pop_times, pop_gap_minutes, pop_home from public.announcements where id = $1', [await save(ctx, { ...OWN, kinds: ['bell'] })]);
      assert.deepEqual([plain.pop_times, plain.pop_gap_minutes, plain.pop_home], [null, null, false]);
      const id = await save(ctx, { ...OWN, pop_times: 1 });
      for (let i = 0; i < 2; i += 1) {
        await act(ctx, id, 'test');
        assert.equal((await popup(ctx, ctx.boss)).id, id);
        await tap(ctx, ctx.boss, id, 'popup');
        assert.equal(await popup(ctx, ctx.boss), null);
      }
      await assert.rejects(ctx.as({ userId: ctx.boss.userId, role: 'authenticated' }, (c) => c.query('select * from public.announcement_shows')), /permission denied/);
      await clear(ctx);
    },
  },
  {
    name: 'the rollback works, and the file runs again',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000563_popup_behaviour${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      await ctx.admin.query(file('migrations', '.sql'));
      assert.ok(await save(ctx, OWN));
    },
  },
];
