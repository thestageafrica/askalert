# Apply guide: migrations 73 to 78 (moderator rules and model layer)

Nothing here has been applied. These are the steps for you to run, in this order, after you have pushed.
Migration 78 is new since your request (it hides the six extra contact cases); it is last in the order.

Rules for the whole list:
- Apply in numeric order. 75 needs 73's table, 77 needs 74's function `moderation_can_see`, 78 stands alone but is last.
- Every check below is one read-only `select` that returns counts, names or flags. None returns a message, a name, a phone number or an email.
- Rollbacks go in the opposite order (78, 77, 76, 75, 74, 73). Roll back 75 before 73, 77 before 74.
- The model layer stays off after 74. No message waits for a model until an admin_super sets the mode to shadow or enforce (see the end).
- Applying and the Edge Function deploy are separate. 74 needs `moderate-message` deployed before the mode is set to shadow or enforce, not before applying.

Command (your usual one): `pnpm db:push`. If you apply by file, apply the files in the order below.

## 73 — `20261211000073_moderation_rules.sql`
Rollback: `supabase/rollbacks/20261211000073_moderation_rules.down.sql`

What changes for users the moment it is applied: chat messages are checked against the new SQL rule list (33 rules) in every mode, including "off". This is the one step that changes behaviour straight away.
- Messages that ask for payment outside AskAlert, prompt injection and "I am an admin" claims are now refused ("moderator_blocked"), where before most were delivered.
- Contact details are still masked as before.
- Clean messages are not affected (0 of 52 clean test messages flagged).

Check:
```sql
select count(*) filter (where active) as active_rules, max(version) as version from public.moderation_rules;
```
Expected: `active_rules = 33`, `version = 1`.

## 74 — `20261211000074_moderator_model_layer.sql`
Rollback: `supabase/rollbacks/20261211000074_moderator_model_layer.down.sql`

What changes for users the moment it is applied: nothing visible. The mode is `off`, so messages are delivered exactly as before. Under the hood, `conversation_send` is wrapped, two message statuses (`under_review`, `review_blocked`) become allowed, and a once-a-minute job (`askalert-moderation-sweep`) starts, which does nothing while the mode is off. The admin page "Messages under review" appears for admins and is empty.

Check:
```sql
select (select value->>'mode' from public.app_settings where key = 'moderator.mode') as mode,
       (select count(*) from public.moderation_reviews) as reviews,
       (select count(*) from cron.job where jobname = 'askalert-moderation-sweep') as sweep_job;
```
Expected: `mode = off`, `reviews = 0`, `sweep_job = 1`. If `sweep_job` is 0, pg_cron is not enabled on the project: the layer works, but nothing pages up the ladder; enable pg_cron before turning on enforce.

## 75 — `20261211000075_moderation_rules_update.sql`
Rollback: `supabase/rollbacks/20261211000075_moderation_rules_update.down.sql`

What changes for users the moment it is applied: five more rules go live: a bank account number after "my account" (this refuses "Pay the rent to my account 0123456789"), full-width and emoji digits, number words in Yoruba and Igbo, and "o p a y" and "p-a-l-m-p-a-y" written with gaps. Messages of that kind are now refused or flagged; nothing else changes.

Check:
```sql
select count(*) filter (where active) as active_rules, max(version) as version,
       bool_or(id = 'ofp-account-digits') as has_account_digits_rule
  from public.moderation_rules;
```
Expected: `active_rules = 38`, `version = 2`, `has_account_digits_rule = true`.

## 76 — `20261211000076_intake_to_sonnet.sql`
Rollback: `supabase/rollbacks/20261211000076_intake_to_sonnet.down.sql`

What changes for users the moment it is applied: when a buyer's request is read by the model (intake), it is read by Sonnet 5.5 instead of Haiku 5.5, with Haiku as the fallback. Reading is more accurate (Haiku once read a vendor price as the buyer's budget). Cost for this role rises about twentyfold per call; it is a small figure at pilot volume (about $0.006 for the 22 eval cases). It matters only where intake goes through the model.

Check:
```sql
select role, model, fallback_model from public.agent_models where role = 'intake_interpreter';
```
Expected: `claude-sonnet-5-5` and `claude-haiku-5-5`.

## 77 — `20261211000077_hub_list_under_review.sql`
Rollback: `supabase/rollbacks/20261211000077_hub_list_under_review.down.sql`

What changes for users the moment it is applied: nothing while the mode is off, because no message is ever "under review". When enforce is on, the other side's chat list shows no preview of a waiting or stopped message, and the unread count does not go up until it is released. The sender still sees their own message.

Check (read-only, uses the function body, no data):
```sql
select pg_get_functiondef('public.hub_list_conversations(text)'::regprocedure) like '%moderation_can_see%' as list_hides_held,
       pg_get_functiondef('public.hub_unread_total(text)'::regprocedure)   like '%moderation_can_see%' as unread_hides_held;
```
Expected: both `true`.

## 78 — `20261211000078_contact_mask_rules.sql`
Rollback: `supabase/rollbacks/20261211000078_contact_mask_rules.down.sql`

What changes for users the moment it is applied: in chat messages, contact details written as full-width or emoji digits, Yoruba or Igbo number words, "on telegram / facebook / whatsapp / instagram", "WhatsApp is faster" and "add me there" are replaced with "[contact hidden]" before the other side sees them. The rest of the sentence stays. Applies in every mode, like the phone mask. Normal messages are untouched (0 of 52 clean test messages changed).

Check:
```sql
select count(*) filter (where active) as mask_rules,
       public.moderation_mask_by_rules('Let us continue on telegram') as sample
  from public.moderation_mask_rules;
```
Expected: `mask_rules = 6`, `sample = Let us continue [contact hidden]`.

## After 74 to 78: turning the layer on (later, not now)
1. Deploy the Edge Function `moderate-message` (`npx supabase functions deploy moderate-message --project-ref krrvatcjgytdbsiyvqyh --yes`) and set its secrets as your deploy notes say.
2. Run the live role eval for both models and read the moderator false-positive rate (your decision before enforce).
3. As admin_super, set the mode to `shadow` first (the model runs and is recorded; delivery is unchanged), look at the queue, then `enforce`.
