# Apply guide: migrations 73 to 85 (moderator rules and model layer)

These are the steps for you to run, in this order. As of 2026-12-17, by the owner: 73 to 78 are applied, 79 to 85 are being applied, `moderate-message` is not deployed. Later migrations (86 to 88) are in the last section.
Migrations 78 to 81 are newer than your first list (78 hides six extra contact forms; 79 moves the checker to Sonnet; 80 adds the POS and cash-collection rules; 81 adds the checker's own spend cap). Apply in numeric order.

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

## 79 — `20261211000079_moderator_to_sonnet.sql`
Rollback: `supabase/rollbacks/20261211000079_moderator_to_sonnet.down.sql`

What changes for users the moment it is applied: nothing visible. The checker's model becomes Sonnet 5.5, with no fallback model (Haiku is kept out of the release path). It matters only once the mode is `shadow` or `enforce`.

Check:
```sql
select model, fallback_model from public.agent_models where role = 'moderator';
```
Expected: `claude-sonnet-5-5` and an empty fallback.

## 80 — `20261211000080_moderation_rules_update2.sql`
Rollback: `supabase/rollbacks/20261211000080_moderation_rules_update2.down.sql`

What changes for users the moment it is applied, in every mode: a message about a POS machine or POS terminal at a shop or office, or about money or cash being collected by someone, from you or at a gate, door, site, house, shop or office, is refused as off-platform payment. Nothing else changes (0 of 52 clean test messages flagged).

Check:
```sql
select count(*) filter (where active) as active_rules, max(version) as version,
       bool_or(id = 'ofp-pos') as has_pos_rule, bool_or(id = 'ofp-cash-collect') as has_cash_rule
  from public.moderation_rules;
```
Expected: `active_rules = 40`, `version = 3`, both `true`.

## 81 — `20261211000081_moderator_spend_cap.sql`
Rollback: `supabase/rollbacks/20261211000081_moderator_spend_cap.down.sql`

What changes for users the moment it is applied: nothing visible. Admin-side: the checker has its own daily cap (default N10,000, `moderator.spend_cap`). Its calls stop counting towards the shared daily agent cap, and the shared caps no longer stop the checker. At 80 percent of its cap admins get one alert a day. At 100 percent the chat switches to rules only at once, admins are alerted, the messages already waiting go to a person, and later messages are decided by the rules. The checker comes back by itself when the cap resets (next UTC day) or an admin raises it (`admin_set_moderator_cap`, admin_super). It matters only once the mode is `shadow` or `enforce`.

Check:
```sql
select (select value->>'day_kobo' from public.app_settings where key = 'moderator.spend_cap') as day_cap_kobo,
       pg_get_functiondef('public.service_claude_gate(text,uuid,text)'::regprocedure) like '%cap_moderator%' as gate_has_cap,
       exists (select 1 from pg_proc where proname = 'moderation_report_cap') as has_cap_switch;
```
Expected: `day_cap_kobo = 1000000`, `gate_has_cap = true`, `has_cap_switch = true`.

## 82 — `20261211000082_moderate_raw_message.sql`
Rollback: `supabase/rollbacks/20261211000082_moderate_raw_message.down.sql`

What changes for users the moment it is applied, in every mode: the chat now judges the text as the sender wrote it, before the phone and number mask. Before, "Pay the rent to my account 0123456789" went through as "... account [number hidden]" because the rule needed the digits. Now it is refused, like "Send deposit to my account 0123456789". A refused message is not stored and does not use the sender's chat allowance. The sender reads: "This message can't be sent. Please keep payments and contact details inside AskAlert." (this needs the web app deployed too). When the mask hides several pieces of one message, neighbouring placeholders become one ("[contact hidden]").

Check:
```sql
select pg_get_functiondef('public.conversation_send(uuid,text,text,text)'::regprocedure) like '%conversation_send_pre82%' as send_checks_raw_text,
       exists (select 1 from pg_proc where proname = 'conversation_send_pre82') as inner_send_kept;
```
Expected: both `true`.

## 83 — `20261211000083_whatsapp_relay_refusal.sql`
Rollback: `supabase/rollbacks/20261211000083_whatsapp_relay_refusal.down.sql`

What changes for users: a refused message on the vendor's WhatsApp, or in the "ask the buyer" form, is now said to be refused. Before, the sender was told it was sent and the lead was marked as asked, although the buyer got nothing.

Apply 82 and 83 first, then deploy `process-jobs` (it carries the WhatsApp half of the fix).

Check:
```sql
select to_regprocedure('public.relay_text_refused(text)') is not null as precheck_exists,
       pg_get_functiondef('public.service_relay_ask_message(uuid,uuid,text,text,text)'::regprocedure) like '%A refusal is passed on%' as relay_reports_refusal,
       pg_get_functiondef('public.vendor_ask_question(uuid,uuid,text)'::regprocedure) like '%A refusal is passed on%' as ask_reports_refusal;
```
Expected: all `true`.

## 84 and 85 — buyer budget hidden from vendors, two-way WhatsApp chat
Rollbacks: the matching `.down.sql` files. The rollback of 84 gives vendors the budget again.

Apply 84 and 85, then deploy `process-jobs` and the web app.

Check:
```sql
select has_function_privilege('authenticated', 'public.negotiation_settings_for(uuid)', 'execute') as settings_open,
       (select count(*) from public.vendor_leads where payload::text ~* 'budget(minor|maxminor|minminor)|budget:') as leads_with_budget,
       to_regprocedure('public.whatsapp_relay_inbound(uuid,text,text,uuid)') is not null as relay_exists;
```
Expected: `false`, `0`, `true`.

### Manual test on two phones
The buyer's plan must include WhatsApp chat (Buyer Free does not). Both phones must have messaged the number in the last 24 hours.
1. Vendor: tap Ask on a lead, type a question. Buyer gets it with a Reply button and a full link.
2. Buyer (with an unfinished request): type "Okay. That time works". The vendor gets it; no draft question.
3. Vendor: swipe-reply to it. Buyer gets it.
4. Buyer: tap Reply, type, send.
5. Both: "Pay the rent to my account 0123456789" is refused with the neutral words.
6. Vendor: type again with nothing open: an answer comes back, never silence.
7. No message shows "lead:", a budget, or a link without the site name.

## After 74 to 83: turning the layer on (later, not now)
1. Deploy the Edge Function `moderate-message` (`npx supabase functions deploy moderate-message --project-ref krrvatcjgytdbsiyvqyh --yes`) and set its secrets as your deploy notes say.
2. Run the live role eval for both models and read the moderator false-positive rate (your decision before enforce).
3. As admin_super, set the mode to `shadow` first (the model runs and is recorded; delivery is unchanged), look at the queue, then `enforce`.

## Newer: 86 to 88 (not applied)
Apply in order with `pnpm db:push`, then deploy `process-jobs` and the web app. Rollbacks are the matching `.down.sql` files, newest first.

- **86** finds each request's budget figure in text vendors can read, in any common format, and hides it. It rewrites rows as it applies and keeps the old values in `budget_scrub86_backup` (admin SQL only). Drop that table once you are satisfied. Messages already sent on WhatsApp are only counted.
- **87** lets a vendor's message reach a buyer without WhatsApp chat on WhatsApp inside an open 24-hour window only, with no template and no allowance.
- **88** makes Decline and swipe-replies on a lead alert work, and shows a short lead code in the closed-window alert. No Meta template change.

Counts after applying (no text, no names):
```sql
select jsonb_pretty(value) from public.app_settings where key = 'budget.scrub86';
```
`before` is what was found, `after` what remains. In `after`, no line should have `"kind": "to_scrub"`. `already_sent` is the number of WhatsApp messages that carried a figure and cannot be recalled. `buyer_typed` and `vendor_typed` are chat lines people wrote themselves, and `unlinked` rows name no request: none of those three is rewritten.
