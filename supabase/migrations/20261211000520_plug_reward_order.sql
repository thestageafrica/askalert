-- Plug Track: one order for reward credit. The oldest reward first; of rewards that came at the same moment, the lower step first; then the id.
-- Before this, rewards that came together were spent in the order of a random id, which could change what was taken back later.
-- Spending, taking back and ending all follow it. No reward and no balance changes when this is applied.
-- Down: supabase/rollbacks/20261211000520_plug_reward_order.down.sql

select public.migration_patch('520', 'public.plug_reward_spend()', array[
  'order by vested_at, id for update loop', 'order by vested_at, step, id for update loop']);

-- A person has a step and kind once at most (plug_rewards_once), so step and kind settle every tie here. Rewards not earned yet come last, by step.
select public.migration_patch('520', 'public.plug_refresh(uuid, text)', array[
  'x(step, kind, value, needs, friends) order by 1, 2 desc', 'x(step, kind, value, needs, friends)
    order by (select r.vested_at from public.plug_rewards r where r.user_id = p_user and r.mode = p_mode and r.step = x.step and r.kind = x.kind
                 and r.status in (''VESTED'', ''USED'')) nulls last, 1, 2 desc']);

select public.migration_patch('520', 'public.plug_run(integer)', array[
  'order by expires_at limit greatest(p_limit, 1)', 'order by expires_at, vested_at, step, id limit greatest(p_limit, 1)']);
