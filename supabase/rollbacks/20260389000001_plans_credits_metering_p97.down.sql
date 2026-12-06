-- Rollback Prompt 97 schema (engines restored by prior migrations on redeploy).

drop function if exists public.consume_entitlement_or_raise(uuid, text, text, jsonb, text);
drop function if exists public.consume_entitlement(uuid, text, text, jsonb, text);
drop function if exists public.credit_ledger_apply(uuid, text, text, integer, text, text, uuid, jsonb);
drop function if exists public.usage_count_for_meter(uuid, text, text, timestamptz);
drop function if exists public.plan_features_for_subscription(public.subscriptions);
drop function if exists public.plan_limits_for_subscription(public.subscriptions);
drop function if exists public.entitlement_credit_cost(text);
drop function if exists public.entitlement_unit_cost(text);
drop function if exists public.ensure_credit_wallet(uuid, text);
drop function if exists public.ensure_plan_assignment(uuid, text);

drop table if exists public.entitlement_consumptions;
drop table if exists public.credit_ledger;

alter table public.usage_events drop column if exists idempotency_key;
alter table public.usage_events drop column if exists action;
alter table public.usage_events drop column if exists mode;

-- Restore credit_wallets single-column PK (best-effort).
alter table public.credit_wallets drop constraint if exists credit_wallets_mode_check;
alter table public.credit_wallets drop constraint if exists credit_wallets_pkey;
alter table public.credit_wallets drop column if exists mode;
alter table public.credit_wallets add primary key (user_id);

drop index if exists subscriptions_one_active_per_mode_idx;
alter table public.subscriptions drop constraint if exists subscriptions_mode_check;
alter table public.subscriptions drop column if exists mode;
