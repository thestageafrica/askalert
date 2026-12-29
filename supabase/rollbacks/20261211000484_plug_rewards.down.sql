-- Down for 20261211000484_plug_rewards.sql. 485 comes off first. Credit already given stays in the wallets; the record of why is lost.
drop table public.plug_reward_events;
drop table public.plug_rewards;
drop table public.plug_track_progress;
drop table public.plug_budget;
notify pgrst, 'reload schema';
