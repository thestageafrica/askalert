-- Down for 20261211000520_plug_reward_order.sql. Rewards that come together are spent in the order of a random id again.
select public.migration_patch('520 down', 'public.plug_run(integer)', array[
  'order by expires_at, vested_at, step, id limit greatest(p_limit, 1)', 'order by expires_at limit greatest(p_limit, 1)']);
select public.migration_patch('520 down', 'public.plug_refresh(uuid, text)', array[
  'x(step, kind, value, needs, friends)
    order by (select r.vested_at from public.plug_rewards r where r.user_id = p_user and r.mode = p_mode and r.step = x.step and r.kind = x.kind
                 and r.status in (''VESTED'', ''USED'')) nulls last, 1, 2 desc', 'x(step, kind, value, needs, friends) order by 1, 2 desc']);
select public.migration_patch('520 down', 'public.plug_reward_spend()', array[
  'order by vested_at, step, id for update loop', 'order by vested_at, id for update loop']);
