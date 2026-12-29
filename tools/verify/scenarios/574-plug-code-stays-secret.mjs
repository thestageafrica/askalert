/** Scenario 574: after a whole invite, the code is in no table and no notice. */
import assert from 'node:assert/strict';
import { check, join, person, plugOff, plugOn, referrer, sender, service, ticketFor, verify } from '../p45-fixtures.mjs';

export const title = 'Plug Track: a code is written down nowhere';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };

export const tests = [
  {
    name: 'typed, linked and sent on WhatsApp: no text or JSON column in the database holds the code',
    async run(ctx) {
      const a = await referrer(ctx);
      const typed = await person(ctx, { meta: { plug_ticket: await ticketFor(ctx, a.code) } });
      await verify(ctx, typed);
      await check(ctx, typed);
      await person(ctx, { meta: { plug_ticket: await ticketFor(ctx, a.code, { source: 'LINK' }) } });
      const s = await sender(ctx);
      await join(ctx, s.id, a.code);
      await service(ctx, 'select public.plug_late_entry($1, $2) as r', [(await person(ctx)).userId, a.code]);
      const columns = (await ctx.admin.query(
        `select c.table_schema as s, c.table_name as t, string_agg(format('%I::text', c.column_name), ',') as cols
           from information_schema.columns c join information_schema.tables b using (table_schema, table_name)
          where c.table_schema in ('public', 'auth') and b.table_type = 'BASE TABLE' and c.data_type in ('text', 'jsonb', 'json', 'character varying', 'ARRAY')
          group by 1, 2`)).rows;
      assert.ok(columns.length > 100);
      const found = [];
      for (const c of columns) {
        const hit = await ctx.admin.query(`select 1 from "${c.s}"."${c.t}" where concat_ws(' ', ${c.cols}) ilike $1 limit 1`, [`%${a.code}%`]);
        if (hit.rowCount) found.push(c.t);
      }
      assert.deepEqual(found, []);
      await plugOff(ctx);
    },
  },
];
