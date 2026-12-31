/** Migrations 544 and 545 change functions of 295 and 538 to 543. A test that takes one of those back undoes these first, last one first. */
import { readFileSync } from 'node:fs';

const LATER = ['20261211000544_editable_limits', '20261211000545_refund_status_tracking'];
const file = (dir, name, end) => readFileSync(new URL(`../../supabase/${dir}/${name}${end}`, import.meta.url), 'utf8').replace(/\r/g, '');

export const laterOff = async (ctx) => { for (const name of [...LATER].reverse()) await ctx.admin.query(file('rollbacks', name, '.down.sql')); };
export const laterOn = async (ctx) => { for (const name of LATER) await ctx.admin.query(file('migrations', name, '.sql')); };
