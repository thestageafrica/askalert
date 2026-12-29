/** Shared setup for the Prize Draw scenarios (580 on). */
import { row, rpc, scannerOn, staff as createAdmin } from './p44-fixtures.mjs';
import { service } from './p45-fixtures.mjs';

/** The same curve library that process-jobs loads (the version is fixed in its deno.json). */
export const { bls12_381 } = await import(new URL('../../node_modules/.pnpm/@noble+curves@1.9.7/node_modules/@noble/curves/esm/bls12-381.js', import.meta.url));

export const setDraw = (ctx, on) => ctx.admin.query("update public.feature_switches set enabled = $1 where key = 'prize_draw_enabled'", [on]);
export const lagosDay = async (ctx, add = 0) => (await row(ctx, "select ((now() at time zone 'Africa/Lagos')::date + $1::int)::text as d", [add])).d;
export const fields = async (ctx, more = {}) => ({
  title: 'A new generator', description: 'One generator, delivered in Lekki', prize_type: 'PHYSICAL', prize_value_kobo: 50000000, period_months: 1, starts_on: await lagosDay(ctx),
  max_entries_per_user: 3, min_job_value_kobo: 0, entries_per_referrals: 5, eligible_mode: 'buyer', terms_text: 'Terms for the test campaign', free_entry_enabled: false, ...more,
});
export const signOff = (ctx, boss) => rpc(ctx, boss, "select public.admin_record_legal_signoff('Written answer from the lawyer, received by letter', 'Drive: legal folder') as r");
export const save = async (ctx, boss, more = {}, id = null) => rpc(ctx, boss, 'select public.admin_save_prize_campaign($1, $2) as r', [id, JSON.stringify(await fields(ctx, more))]);
/** Sends a picture the way the admin site does, then gives the scanner's answer. */
export async function picture(ctx, who, owner, { kind = 'prize', answer = 'clean', type = 'image/png' } = {}) {
  await scannerOn(ctx);
  const slot = await rpc(ctx, who, 'select public.club_image_start($1, $2, $3) as r', [kind, owner, type]);
  await ctx.as({ role: 'authenticated', sub: who.userId }, (c) => c.query("insert into storage.objects (bucket_id, name, metadata) values ('club-media', $1, $2)", [slot.path, JSON.stringify({ mimetype: type, size: 20000 })]));
  await rpc(ctx, who, 'select public.club_image_submit($1) as r', [slot.image_id]);
  if (answer) await service(ctx, 'select public.record_club_image_check($1, $2, false, false) as r', [slot.image_id, answer]);
  return slot;
}
/** A campaign that is live, with everything the checklist asks for. */
export async function liveCampaign(ctx, boss, more = {}) {
  if (!(await row(ctx, "select 1 as y from public.legal_signoffs where scope = 'prize_draw' limit 1"))) await signOff(ctx, boss);
  await service(ctx, "select public.service_prize_key_seen('k1') as r");
  const id = await save(ctx, boss, more);
  await rpc(ctx, boss, 'select public.admin_prize_make_seed($1) as r', [id]);
  await picture(ctx, boss, id);
  await rpc(ctx, boss, "select public.admin_prize_image_alt($1, 'A red generator on a white floor') as r", [id]);
  await rpc(ctx, boss, "select public.admin_prize_go_live($1, 'Everything is ready') as r", [id]);
  return id;
}
export const campaign = (ctx, id) => row(ctx, 'select * from public.prize_campaigns where id = $1', [id]);
export const boss = (ctx) => createAdmin(ctx, 'admin_super');
/** Moves a live campaign back in time. The lock on its dates is lifted for this line only. */
export async function back(ctx, id, days) {
  await ctx.admin.query('alter table public.prize_campaigns disable trigger prize_keep');
  try {
    await ctx.admin.query('update public.prize_campaigns set starts_at = starts_at - make_interval(days => $2), ends_at = ends_at - make_interval(days => $2) where id = $1', [id, days]);
  } finally {
    await ctx.admin.query('alter table public.prize_campaigns enable trigger prize_keep');
  }
}
/** To the time between the freeze and the end. */
export const toFreeze = async (ctx, id) => {
  const { d } = await row(ctx, 'select ceil(extract(epoch from (ends_at - interval \'47 hours\' - now())) / 86400)::int as d from public.prize_campaigns where id = $1', [id]);
  await back(ctx, id, d);
  await run(ctx);
};
/** Past the end: closed, ready to draw. Moves the announced round into the past too, so it can be fetched. */
export const toEnd = async (ctx, id) => {
  if (!(await campaign(ctx, id)).frozen_at) await toFreeze(ctx, id);
  await back(ctx, id, 4);
  await run(ctx);
};
export const run = (ctx) => service(ctx, 'select public.prize_run() as r');
export const agree = (ctx, who, id) => rpc(ctx, who, 'select public.my_prize_claim($1, true, 1) as r', [id]);
export const card = (ctx, who, mode = 'buyer') => rpc(ctx, who, 'select public.my_prize($1) as r', [mode]);
export const tickets = async (ctx, id, who = null) =>
  (await ctx.admin.query("select ticket_number as n from public.prize_entries where campaign_id = $1 and status = 'ACTIVE' and ($2::uuid is null or user_id = $2) order by 1", [id, who?.userId ?? null])).rows.map((r) => r.n);
export const clean = async (ctx) => {
  await ctx.admin.query("update public.prize_campaigns set status = 'CANCELLED', cancel_reason = 'test over' where status in ('DRAFT', 'LIVE', 'CLOSED')");
  await ctx.admin.query('delete from public.prize_entry_friends');
};
