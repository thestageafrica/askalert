# Deploy manifest: eight rounds

**Where it stands on 2 January 2027**

| Round | Migrations | Commit | State |
|---|---|---|---|
| First | 481 to 504 | `70d6046` | The migrations are in production, as the owner reported |
| Second | 505 to 514 | `09607d52415b81c5f5e7276d393b42db11b9d6ee` | **Live.** Before it went out: The full database check gave 2,130 passed and 1 failed on `8f2bf93`. That one was a test fault, and only that test changed since |
| Third | 515 to 519 | `38484ddc18d9e9c79f5f323c87407936de2361fe` | **Live.** Production is at 519. The full database check passed on the same files |
| Plug follow-up | 520 | In round 4 | Must be applied before `plug_enabled` is switched on. Goes out with rounds 4 and 5 |
| Round 4 | 520 to 530 | See "DEPLOY DAY" | **Live**, together with round 5 |
| Round 5 | 531 to 535 | See "DEPLOY DAY" | **Live**, together with round 4 |
| Round 6 | 536 | `0eeb7c9` | **Live.** Production is at 536 |
| Round 7 | 537 to 554 | `a24a420c` | **Live.** Production is at 554 |
| Round 8 | 555 to 563 | `ROUND_8_HASH` | **Next.** Follow "ROUND 8, THE ONE LIST" at the end. Not pushed, applied or deployed |

**GitHub main now:** `a24a420c`, the round 7 commit. Round 8 comes after it, as one normal push: never force one.

The local branches `deploy/round-2` and `deploy/round-3` name the two commits. `deploy/round-4-5` names the Deploy Day commit, `1c826e035effe9266fd04bcf7873931d3bbbbe5b`: push that one, not the newest one on main.

# DEPLOY DAY: rounds 4 and 5 together, migrations 520 to 535

**Use this list.** The sections "ROUND 4" and "ROUND 5" below explain each part. Where their steps differ from this list, this list counts. Nothing here is pushed, applied or deployed. Nothing here changes how money moves.

**Commit to deploy.** This prints it. It is the commit that adds the one preflight:

```powershell
git log -1 --diff-filter=A --format=%H -- docs/PREFLIGHT_520_TO_535.sql
```

It comes after GitHub main, `38484ddc18d9e9c79f5f323c87407936de2361fe`: a normal push, never a forced one.

## The one list

Do steps 1 to 10 in one quiet hour, in a clean copy of the commit. If a step does not show what it must, stop there. After step 6 the live apps keep working, so you can wait.

| Step | Do | You must see |
|---|---|---|
| 0 | The day before, in the clean copy, set up as in [VERIFY_FRESH_COPY.md](VERIFY_FRESH_COPY.md): `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. Allow about two hours | All pass, on exactly the hash above. **Not done yet on this commit** |
| 1 | Set the switches as in "Switches and secrets on deploy day" | The column "From step 1" |
| 2 | Take a database backup | The backup is listed in Supabase |
| 3 | `select max(version) from supabase_migrations.schema_migrations;` | `20261211000519` |
| 4 | `docs/PREFLIGHT_520_TO_535.sql` in the SQL editor. It only reads | First line `TOTAL: 84 yes, 0 no`. Any "no": do not push |
| 5 | Command A, the dry run | **Exactly 16 files**, 520 to 535, as listed below, and nothing else |
| 6 | Command B, the migrations | 16 applied, no error. The newest version is `20261211000535`. Then smoke test 1 |
| 7 | Commands C, D and E, for `process-jobs`. Do it straight after step 6 | Admin, Health shows this commit. Then smoke test 2 |
| 8 | Push the commit to main, once. Cloudflare builds admin and web from the same push. Either may end first | Both builds are green |
| 9 | Smoke test 3 for admin, smoke test 4 for web | As written there |
| 10 | The checks on a phone and in Admin, in the order below | As written in [BROWSER_CHECKLIST.md](BROWSER_CHECKLIST.md) |
| 11 | The next morning: the query in "Smoke tests, round 4" under "The next morning" | Both numbers get smaller each day |

A. The dry run:

```powershell
pnpm exec supabase db push --remote --dry-run
```

The 16 files, in this order:

1. `20261211000520_plug_reward_order.sql`
2. `20261211000521_window_code_and_relay_undo.sql`
3. `20261211000522_person_cards_membership_id.sql`
4. `20261211000523_ended_request_no_accept.sql`
5. `20261211000524_ask_one_vendor.sql`
6. `20261211000525_admin_vendor_desk.sql`
7. `20261211000526_admin_dashboard.sql`
8. `20261211000527_health_page_and_failure_notices.sql`
9. `20261211000528_run_history_cleanup.sql`
10. `20261211000529_watchdog_second_wave_once.sql`
11. `20261211000530_calmer_jobs_and_retention.sql`
12. `20261211000531_whatsapp_template_final_wording.sql`
13. `20261211000532_whatsapp_channel.sql`
14. `20261211000533_channel_post_numbers.sql`
15. `20261211000534_plug_page.sql`
16. `20261211000535_prize_page.sql`

B. The migrations:

```powershell
pnpm db:push
```

C. The stamp, so the function can say which commit is live:

```powershell
node scripts/stamp-process-jobs.mjs
```

D. The function:

```powershell
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh
```

E. Take the stamp out of the folder again:

```powershell
git checkout -- supabase/functions/process-jobs/build-info.ts
```

## Edge Functions, both rounds

**One function: `process-jobs`, deployed once.** Compared file by file with the live commit `38484dd`, no other function and no worker changed.

| Change in `process-jobs` | From |
|---|---|
| The code in the WhatsApp pull-up message, the seconds to cancel a message, and the allowlist fix | Round 4 |
| It no longer runs the desk check each minute, and keeps WhatsApp's own error number | Round 4 |
| **Migration 531, the templates: yes, it changed this function**, in `outbox-store.ts` and its bundle. It uses a new template in place of a live one, but only after Meta has approved it | Round 5 |
| The one Channel invitation after a saved request. With the switch off it sends nothing | Round 5 |

**531 before the new `process-jobs`, always.** The new function reads a column that 531 adds. Without it, no template message goes out. So to go back below 531, put the old function back first.

## Switches and secrets on deploy day

Read in production on 31 December 2026. The deploy itself changes no switch that exists today. It adds one, `channel_enabled`, which starts off.

| Switch or secret | Now | From step 1 | After step 10 |
|---|---|---|---|
| `plug_enabled` | **ON**, for testing | OFF for the public. See the note | OFF until the lawyer agrees and `PLUG_LINK_SECRET` is set |
| `plug_referral_code_field` | **ON**, for testing | OFF for the public | OFF, the same reasons |
| `staged_payout` | **ON**, for testing | OFF for the public | OFF until the wording and the fee are approved |
| `prize_draw_enabled` | Off | OFF | OFF until the lawyer agrees and `PRIZE_WINNER_KEY` is set |
| `channel_enabled` | Does not exist yet | Step 6 makes it, OFF | OFF until the Channel exists and its link is saved. See [CHANNEL_RUNBOOK.md](CHANNEL_RUNBOOK.md) |
| `club_enabled`, `club_payments`, `club_whatsapp_join` | **ON** | Your decision | Your decision. The wording is with the lawyer |
| `club_dollar_payments`, `club_savings_claims`, `club_uncollected_policy` | Off | OFF | OFF |
| `demand_rematch_enabled`, `lead_pricing`, `recruit_tasks_enabled`, `recruiter_rewards_enabled`, `vendor_nominations_enabled`, `places_*` | Off | OFF | OFF |
| `window_prompt_enabled` | ON | As it is | ON |
| `chat_media_into_whatsapp` | ON | As it is | As it is. Outside the 24-hour window nothing goes, because its template is a draft |
| Refund job `askalert-process-refunds` | Runs and fails every 5 minutes | Nothing to do | Off since step 6. It stays off |
| `payment_provider_settings.sandbox` | **On: Flutterwave test mode** | As it is | As it is. Decide the late payment question before it is turned off |
| `WHATSAPP_REPLY_MODE` | Set | `allowlist` | `allowlist` |
| `ESCROW_ENABLED` | Not set | Not set | Not set |
| `CRON_SHARED_SECRET` | Set | Do not change it | The same |
| `PLUG_LINK_SECRET`, `PRIZE_WINNER_KEY` | Not set | Not needed today | Needed before their switches go on |

**No new secret is needed.**

**Note.** Leaving the three test switches on does not break any step. But they are not limited to testers: every signed-in person sees Plug Track, and every buyer can choose to pay in two parts.

## What the migrations do to the live apps

**The live web, admin and `process-jobs` keep working with 520 to 535 applied.** A test database at 519 was compared with one at 530 and one at 535:

- No function is gone. No function has other arguments, another kind of answer or other access. No existing column changed.
- Six columns were added to existing tables. The live apps do not read them.
- The functions round 4 changes are listed in "The live apps with 520 to 530 applied". The only new refusals are an ended request, and staff who add a second vendor to a request for one vendor.
- Round 5 changes seven functions. For the live apps: `my_plug_track` gives extra fields, which the live page ignores. `my_whatsapp_window` and `vendor_status_notify` answer as before while the Channel is off. The other four only prepare templates that are still drafts, so nothing more and nothing less is sent.

**What round 5 changes with the Channel, the Prize Draw and the legal switches off:** no message, no credit, no draw and no payment changes. These things can be seen:

- `/channel/` and `/community/` exist, and say that they are not open yet.
- `/app/prize-draw/` and `/vendor/prize-draw/` exist, and say that the draw is not open. Nothing links to them.
- The website footer and Help ask once per visit if the Channel is on. The answer is "off", and nothing is shown.
- Admin has the new Channel settings, the post helper, the share words of Plug Track, and 20 template drafts.

**While `plug_enabled` is on,** everybody signed in also sees the new Plug Track page after step 8.

## Smoke tests on deploy day

1. **After the migrations:** the four checks "After the migrations" in "Smoke tests, round 4". The newest version there is now `20261211000535`. Then this. It must give `false`, `0` and `20`:

   ```sql
   select (select enabled from public.feature_switches where key = 'channel_enabled') as channel_on,
          (select count(*) from public.channel_invites) as invited,
          (select count(*) from public.whatsapp_templates where status = 'draft' and name in ('askalert_request_saved', 'askalert_plan_ending', 'askalert_plan_ending_vendor',
            'askalert_plan_ended', 'askalert_plan_ended_vendor', 'askalert_vendor_lead_v2', 'askalert_booking_paid_buyer', 'askalert_quotes_ready_v2',
            'askalert_inspection_fee_receipt_v2', 'askalert_chat_message', 'askalert_chat_message_vendor', 'askalert_chat_media', 'askalert_chat_media_vendor',
            'askalert_booking_update', 'askalert_booking_update_vendor', 'askalert_booking_cancelled', 'askalert_booking_cancelled_vendor',
            'askalert_refund_update', 'askalert_request_update', 'askalert_security_notice')) as drafts;
   ```

2. **After `process-jobs`:** the three checks "After process-jobs" in round 4.
3. **After admin:** the four checks "After admin" in round 4. Then Settings, "Community and Channel" opens and says off.
4. **After web:** the four checks "After web" in round 4. The sign-up check needs `plug_referral_code_field` off. Then `/channel/` says "Our WhatsApp Channel is not open yet".

## The checks after the push, in order

All from [BROWSER_CHECKLIST.md](BROWSER_CHECKLIST.md). Do the first four on a real Android phone with Chrome.

| Order | Steps | About | Needs |
|---|---|---|---|
| 1 | The checkout sheet, 1 to 8 | Paying. Do these first | A booking ready to pay. Steps 2 and 7 need `staged_payout` on. With it off, skip those two |
| 2 | R01 to R07, R09 to R14 | Requests, saved vendors, ask one vendor | A buyer with old requests, and two vendors |
| 3 | W01 to W04 | The WhatsApp card and the pull-up | A super admin |
| 4 | P01 to P05, P07 and P08, then P10 | Plug Track on the phone | `plug_enabled` on for the test. P10 needs the prize switch off |
| 5 | C01 | The Channel pages while it is off | Nobody signed in |
| 6 | N01 to N05 | Health, notices and the bell | Super admin and support |
| 7 | D01 to D05, V01 to V06 | Dashboard and vendors | Super admin, operations, finance, support |
| 8 | P06, P09, R08 | On a computer | As written there |
| Later | C02 to C10 | The Channel itself | On the day the Channel opens |

## Go back

In this order, and only as far as needed: web and admin in Cloudflare, then `process-jobs` from `807c384`, then the rollback files one at a time, from 535 down to 520. What does not come back is in the tables of the two rounds.

# FIRST ROUND: migrations 481 to 504

Kept as a record. The lines below say how things stood before that round.

- **Commit to deploy:** `70d60469cfe3e707dc712adf0a8fca6ebdf9fc98`. The commit that adds this file comes right after it and changes documents only, so deploying that one gives the same app.
- **GitHub main before this round:** `8335e8f75044292da262e9d2dec3cd55e646d894` (the home page build fix, already merged in here as `c060caa`).
- **Production database:** expected at migration 480. Step 1 checks it.

## The order

0. In a clean copy of the commit, set up as in [VERIFY_FRESH_COPY.md](VERIFY_FRESH_COPY.md): `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. All must pass. Take a database backup.
1. In the Supabase SQL editor run the line below. It must say `20261211000480`. If it does not, stop: the preflight was made for 480.

   ```sql
   select max(version) from supabase_migrations.schema_migrations;
   ```

2. Run `docs/PREFLIGHT_PENDING_MIGRATIONS.sql` there. The first line must say `193 yes, 0 no`. It only reads. Any "no": do not push, send me the rows.
3. Choose a quiet hour. Do steps 4 to 6 without a pause between them.
4. Apply the migrations: `pnpm db:push`.
5. **At once** deploy `process-jobs`. **Migration 499 must go out together with `process-jobs`:** the older function builds WhatsApp templates in the old way, and Meta refuses them. Then deploy the other functions in the table.
6. Push the commit, so Cloudflare Pages builds web and admin. The new screens call functions from these migrations, so never push the web first.
7. Do the first-hour checks below, then `docs/BROWSER_CHECKLIST.md`.

## Migrations, in order (24)

| No. | What it does | To undo it | What does not come back |
|---|---|---|---|
| 481 | Plug: settings, switches, list of numbers seen before | Rollback file | The list. It is built again from verified numbers |
| 482 | Plug: invite codes | Rollback file | Every code stops working |
| 483 | Plug: who invited whom | Rollback file | Who invited whom |
| 484 | Plug: rewards tables | Rollback file | The record of why credit was given. The credit stays |
| 485 | Plug: the engine | Rollback file | Credit given stays and no longer ends |
| 486 | Plug: plan discount | Rollback file | Discounts not used yet |
| 487 | Plug: invite links | Rollback file | Nothing. New accounts get no referrer |
| 488 | Plug: JOIN on WhatsApp | Rollback file | **The old plain-text codes this migration clears. Nothing used them** |
| 489 | Plug: screens | Rollback file | Who shares their first name |
| 490 | Plug: abuse checks | Rollback file | Open reviews and card marks |
| 491 | Plug: "Book me" links | Rollback file | Requests to one vendor become ordinary ones |
| 492 | Plug: admin | Rollback file | Nothing |
| 493 | Prize Draw: tables | Rollback file | **Every draw, entry and sign-off** |
| 494 | Prize Draw: admin | Rollback file | Nothing |
| 495 | Prize Draw: tickets | Rollback file | Nothing |
| 496 | Prize Draw: the draw | Rollback file | **Winners' delivery details and the record of steps** |
| 497 | Index for audit history | Rollback file | Nothing. Pages get slow again |
| 498 | One slider to pay in two parts | Rollback file | Nothing. Bookings already paid keep their parts |
| 499 | WhatsApp templates as they are in Meta | Rollback file, **and the old `process-jobs` in the same minute** | Templates stopped by the category rule stay off until you sync in Admin |
| 500 | The two-part fee goes back in proportion | Rollback file | Fee lines already written stay, and are then called processing fee lines |
| 501 | No commission figure reaches a buyer | Rollback file | Nothing. **Undoing it lets buyers read the commission again** |
| 502 | Plug locked until the privacy policy is confirmed; card marks expire | Rollback file | Marks already deleted |
| 503 | The key for winners' details leaves the database | Rollback file, and the old `process-jobs` | **Details locked by the new way are deleted. Winners are asked again** |
| 504 | Live notices, and notices for photo review | Rollback file | Nothing. Notices already sent stay |

The files are `supabase/rollbacks/20261211000NNN_*.down.sql`. Undo from the newest down, one at a time, and never skip one. If only the web or admin is wrong, do not touch the database: roll back the page in Cloudflare Pages. Money that was sent, WhatsApp messages, emails and notices can never be called back.

All 24 were applied in order on a test database at 480, with Windows line endings too, which is what stopped the push at 401.

## Edge functions

| Function | Needed? | Why |
|---|---|---|
| `process-jobs` | **Must, right after the migrations** | 499, 502, 503, the draw check, new words in the WhatsApp bundles |
| `verify-payment` | **Must** | Shared payment check, and the card mark only while Plug is on |
| `reconcile-payment` | **Must** | The same |
| `send-push` | **Must before `staged_payout` goes on** | The new push for a vendor paid in two parts. Deploy it now to be done with it |
| `prize-details` (new) | **Must before Prize Draw goes on** | Locks and opens winners' details |
| `plug-code` (new) | **Must before Plug goes on** | Checks invite codes |
| `initiate-payment`, `send-auth-email`, `send-vendor-status-email`, `unsubscribe` | Optional | A shared wording file changed. What they send is the same |
| `account-security`, `auth-recovery`, `admin-staff` | Optional | A shared email file gained one message they do not send |

```powershell
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh
```

```powershell
npx supabase functions deploy verify-payment reconcile-payment send-push prize-details plug-code --project-ref krrvatcjgytdbsiyvqyh
```

**Webhook Worker, speech Worker and scanner:** no change. Do not deploy them. The web project has a new small server part for invite links, `/p/…`. It goes out with the web build.

New library: `@noble/curves` 1.9.7 (MIT), loaded by `process-jobs` only.

## Secrets and settings

No secret is needed for this deploy itself. These two are needed only before the feature they belong to goes on.

**1. `PRIZE_WINNER_KEY`**, before the first Prize Draw. The steps and how to change it later are in `DEPLOY.md`, "Key for the prize winners' details".

```powershell
$s = Read-Host "Paste PRIZE_WINNER_KEY" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "PRIZE_WINNER_KEY=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

**2. `PLUG_LINK_SECRET`**, before Plug Track. Make one password of 64 letters and digits. The same one goes in two places: Supabase with this command, and the **web** project in Cloudflare Pages (Settings, Variables and Secrets, type Secret), then deploy the web again. Until then every invite link says it is not open.

```powershell
$s = Read-Host "Paste PLUG_LINK_SECRET" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "PLUG_LINK_SECRET=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

Settings to decide in Admin, Usage costs and limits. None blocks the deploy.

| Setting | Starts at | Note |
|---|---|---|
| Two-part payment fee | 1 percent of the part released after the job | 0 to 20. Confirm it before `staged_payout` goes on |
| Largest share released at the start | 100 percent | Lower it if you do not want everything released at the start |
| Days a card mark is kept | 180 | 30 to 730 |
| Plug budget, rewards and limits | As approved in Phase 16 | Read them once before Plug goes on |

Also in Supabase, Database, Publications: `supabase_realtime` must list the `notifications` table after the push. Migration 504 adds it.

## Switches after the deploy

| Switch | State | What it waits for |
|---|---|---|
| `plug_enabled` | **OFF** | The lawyer, the privacy sentence published and recorded, `PLUG_LINK_SECRET`, and migration 520 (the "Plug follow-up" section) |
| `plug_referral_code_field` | **OFF** | The same |
| `prize_draw_enabled` | **OFF** | The lawyer's sign-off, `PRIZE_WINNER_KEY` |
| `staged_payout` | **OFF** | Approved wording, your yes to the fee, a test payment |
| `club_enabled`, `club_payments`, `club_dollar_payments`, `club_savings_claims`, `club_uncollected_policy` | **OFF** | Approved wording. As before |
| `chat_image_text_check`, `chat_media_into_whatsapp` | As they are now | Not touched here |
| `ESCROW_ENABLED` | **false** | Your written confirmation |
| `WHATSAPP_REPLY_MODE` | **allowlist** | The pilot |
| Refund timer `askalert-process-refunds` | **OFF** | You |

The migrations create the three new switches as off. They turn nothing on. Run this to see it:

```sql
select key, enabled from public.feature_switches order by key;
```

## The first hour

1. Admin, Health: no red line, and the job queue goes down.
2. In the SQL editor. The only row must be `notification_templates` (the wording of notices, which signed-in people may only read):

   ```sql
   select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r' and not relrowsecurity;
   ```

3. Admin, WA templates: no template you need is marked as stopped. Send one template to your own number on the allowlist, and it arrives.
4. One small real payment by you: paid, on the invoice, one row in Payments, no error in `verify-payment`.
5. Leave the notifications page open as a buyer, and send that buyer a chat message. The notice appears by itself, with a sound.
6. Add a work photo as a vendor. Staff get a notice, the photo opens in Media being checked, and the vendor gets a notice when it is approved.
7. As a signed-in buyer open a booking and an invoice. No commission figure is shown, and no page shows an error.
8. `/app/plug/` and `/prize-draw/` say they are not open.
9. Supabase, Edge Functions, logs of `process-jobs`: no error that repeats.

**Go back** (web and admin first, in Cloudflare) if a payment is not recorded, a page does not open for many people, or WhatsApp templates are refused. Go back in the database only for a fault that comes from it.

---

# SECOND ROUND: migrations 505 to 514

**After** the deploy above is live and its first hour was good. Nothing here is pushed, applied or deployed. On 30 December 2026 `pnpm build`, the mock scan and the bundle check passed on `8f2bf93`, and the full database check gave 2,130 passed and 1 failed. The failure was a test that depended on a random id (scenario 568). It is corrected in this commit, which differs from `8f2bf93` in that one test file. The full check has not been run again: the owner decides when. Nothing in how buyers pay, vendors are paid or refunds work changes.

- **Commit to deploy:** `09607d52415b81c5f5e7276d393b42db11b9d6ee`. The app, packages, migrations, functions and rollbacks are the same as in `412f9bf`. Only the database check and one document changed
- **What is in it:** the "Confirm job done" rule, the WhatsApp window, photos into WhatsApp, admin tabs and menu numbers, and the vendor supply work. Everything new is off, except the tabs, the numbers and the "Confirm job done" rule.
- **Production database:** at migration 504. Step 1 checks it.

**Do not mix the rounds.** `pnpm db:push` applies every migration in the folder. For the first round run it from a copy of its own commit, `70d6046`, where 505 and later do not exist yet.

## The order, second round

0. In a clean copy of the commit, set up as in [VERIFY_FRESH_COPY.md](VERIFY_FRESH_COPY.md): `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. Take a database backup.
1. `select max(version) from supabase_migrations.schema_migrations;` must say `20261211000504`.
2. Run `docs/PREFLIGHT_505_TO_514.sql` in the SQL editor. The first line must say `112 yes, 0 no`. It covers all 22 existing functions these migrations change. Any "no": do not push.
3. Choose a quiet hour. Do steps 4 to 6 without a pause.
4. `pnpm db:push`.
5. **At once** deploy the functions below.
6. Push the commit, so web and admin build. Never the web first: the pages call the new functions.
7. Do the first-hour checks, then steps B29 to B30, A18 to A20 and S01 to S04 of `docs/BROWSER_CHECKLIST.md`.

## Migrations, second round (10)

| No. | What it does | To undo it | What does not come back |
|---|---|---|---|
| 505 | One rule for "Confirm job done". Stores the confirmed time, and fills it in for jobs already confirmed, from their own history. Old "Is the job done?" notices are closed. No money, payout or part changes | Rollback file | The filled-in times stay, and are right |
| 506 | The sync time of templates the code does not use | Rollback file | Nothing |
| 507 | WhatsApp window: switch, state, "Not now" record, counts, six settings | Rollback file, and the old `process-jobs` | Taps and "don't remind me" choices |
| 508 | Photos from WhatsApp to WhatsApp | Rollback file | Which photos have our own copy. They are then sent as a link |
| 509 | Numbers in the admin menu and on the buyer's Requests. "Vendors contacted" notices are filed under the buyer from now on | Rollback file | When each staff member last opened a page |
| 510 | Prospects, sources, invite links, colleague invites, the funnel report | Rollback file | **All prospects and invite links.** Export first if they are in use |
| 511 | The board of waiting requests, recruiting tasks, a new try when a vendor is approved | Rollback file | Tasks |
| 512 | Google Places: caps, counts, the place id a vendor picked | Rollback file | The place ids and the day counts |
| 513 | Match by hand: the buyer's button, the queue, sending, leads kept for a prospect | Rollback file, and the old `process-jobs` | The match records. Leads that were sent stay, without the label |
| 514 | Recruiter rewards | Rollback file. It **stops** if a reward was paid | Everything about rewards. Export first |

Undo from the highest number down. Never one in the middle.

## Edge functions, second round

| Function | Needed? | Why |
|---|---|---|
| `process-jobs` | **Must, right after the migrations** | 507 and 508 need it. 513 and 514 add pushes and emails that the old one would skip or word wrongly |
| `send-push` | **Must** | The list of push texts changed. The old one does not know the new ones |
| `places` (new) | **Must before any Google Places switch goes on** | It is the only thing that speaks to Google. Without its key it answers "not set up" |
| `send-auth-email`, `send-vendor-status-email`, `unsubscribe` | Optional | A shared list of links gained one page. What they send is the same |

```powershell
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh
```

```powershell
npx supabase functions deploy send-push places --project-ref krrvatcjgytdbsiyvqyh
```

No Worker changes. No new library.

## Secrets and settings, second round

No secret is needed for the deploy. `GOOGLE_PLACES_KEY` is needed only before a Google Places switch goes on: `docs/PLACES_SETUP.md` has every step.

In Supabase, Database, Publications: `supabase_realtime` must list `whatsapp_window_signals`. Migration 507 adds it.

| Setting, Usage costs and limits | Starts at | Note |
|---|---|---|
| Finding vendors: vendors a category needs | 15 | Under this number, a waiting request opens a recruiting task |
| Match by hand: staff are told after, the buyer gets the button after, staff should match within | 24, 24 and 12 hours | |
| Match by hand: counts against the vendor's allowance | Yes | "No" also skips the plan's WhatsApp lead count |
| Google Places caps | **0** | Nothing works until you raise them |
| Recruiter reward and budget | **0** | The programme cannot give anything until you set both |
| Withholding tax | 0 percent | Ask the accountant |

## Switches after the second round

All are created off, and stay off.

| Switch | What it waits for |
|---|---|
| `window_prompt_enabled` | Your yes. In allowlist mode only people on the list ever see it. Admin, WhatsApp rollout, must show the reply mode first: "Not known yet" means `process-jobs` has not reported it |
| `chat_media_into_whatsapp` | The approved privacy sentence, and `docs/TEST_PHOTO_RELAY.md` |
| `manual_match_enabled` | Your browser check, S13 to S19 |
| `recruit_tasks_enabled`, `demand_rematch_enabled`, `vendor_nominations_enabled` | Your browser check, S05 to S10 |
| `places_autocomplete_enabled`, `places_check_enabled`, `places_research_enabled` | The key, a cap, and the wording in `docs/LEGAL_WORDING_NEEDED.md` |
| `recruiter_rewards_enabled` | A lawyer's terms, the accountant, an amount and a budget. It cannot go on without saved terms |
| Everything in the first round's list | As it says there |

## The first hour, second round

1. `select max(version) from supabase_migrations.schema_migrations;` says `20261211000514`.
2. `select key, enabled from public.feature_switches where enabled order by key;` lists only what was on before.
3. A test request reaches a test vendor, in the app and on WhatsApp, as before. The title says "New lead".
4. A push arrives for that lead.
5. A buyer opens a finished booking: no "Confirm job done" button.
6. Admin opens, the menu numbers show, and Requests has the tab "Needs a match", which says it is off.
7. Admin, Health: no new red row. Supabase, logs of `process-jobs` and `send-push`: no error that repeats.
8. After ten minutes: `select jobname, status from cron.job_run_details d join cron.job j using (jobid) where jobname in ('askalert-prospects', 'askalert-supply-demand', 'askalert-recruiter-rewards') order by start_time desc limit 5;` shows no "failed".

**Go back** (web and admin first, in Cloudflare) if a request does not reach vendors, a page does not open for many people, or the WhatsApp worker stops. Go back in the database only for a fault that comes from it, from 514 down.

# THIRD ROUND: migrations 515 to 519

**After** the second round is live and its first hour was good. Nothing here is pushed, applied or deployed. The full check passed on the same files (`d9dd613`) on 30 December 2026: 370 scenario files, 2,153 passed, 0 failed. The rest of step 0 (mock-guard, bundles, build, backup) is still to do. No payment, payout, refund or WhatsApp sending changes.

- **Commit to deploy:** `38484ddc18d9e9c79f5f323c87407936de2361fe`. Every file is the same as in `d9dd613`, so the full check's result counts for it. Its scenario 568 is still the older one, which fails about half the time by chance: the corrected one is on local main
- **What is in it:** the Plan and usage fix, one permanent ID for each person, the Ivy Club membership ID, who is interested in a shipment, the two profile cards, and a grouped bell.
- **Production database:** at migration 514. Step 1 checks it.

**Do not mix the rounds.** For the second round run `pnpm db:push` from a copy of that round's commit, where 515 and later do not exist yet.

If people report the plan fault before you get here, 515 stands on its own. Ask for it as a separate small deploy.

## The order, third round

0. In a clean copy of the commit, set up as in [VERIFY_FRESH_COPY.md](VERIFY_FRESH_COPY.md): `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. Take a database backup.
1. `select max(version) from supabase_migrations.schema_migrations;` must say `20261211000514`.
2. Run `docs/PREFLIGHT_515_TO_519.sql` in the SQL editor. The first line must say `25 yes, 0 no`. It covers all 8 existing functions these migrations change. Any "no": do not push.
3. `pnpm db:push`. 516 gives an ID to every account in one go, and new sign-ups wait while it runs. Choose a quiet hour.
4. Push the commit, so web and admin build. Never the web first: the pages call the new functions.
5. Do the first-hour checks, then steps U01 to U14 of `docs/BROWSER_CHECKLIST.md`.

## Migrations, third round (5)

| No. | What it does | To undo it | What does not come back |
|---|---|---|---|
| 515 | Plan and usage opens for a person with two WhatsApp numbers. The WhatsApp worker reads that person's plan again too | Rollback file | Nothing |
| 516 | The user ID and the membership ID, made for everybody, and the staff search | Rollback file. **Avoid it once people have seen their ID** | **Every ID.** Putting 516 back gives everybody a new one. Export `person_codes` first |
| 517 | Members with both IDs, search, and who is interested | Rollback file | Nothing |
| 518 | The two profile cards | Rollback file | Nothing |
| 519 | The bell groups notices of the same kind | Rollback file | Nothing |

Undo from the highest number down. Never one in the middle.

## Functions, secrets and switches, third round

- Edge functions: **none**. Workers: none. Secrets: none. New library: none.
- Settings: none. Switches: none are added and none change. Everything in the lists of the first and second rounds stays as it says there.

## The first hour, third round

1. `select max(version) from supabase_migrations.schema_migrations;` says `20261211000519`.
2. Everybody has an ID, and no two are the same. Both numbers must be equal: `select count(*), count(distinct user_code) from public.profiles;`
3. Every member has one: `select count(*) from public.club_members m where not exists (select 1 from public.person_codes c where c.kind = 'club' and c.user_id = m.user_id);` says 0.
4. A new test account signs up and has an ID at once.
5. Admin, Users, the person whose plan did not load: Plan and usage opens.
6. A message from a phone on the allowlist is still answered.
7. Supabase, database logs: no error that repeats and names `my_person_ids`, `admin_record_people` or `get_plan_state_for_user`.

**Go back** (web and admin first, in Cloudflare) if new people cannot sign up, or a page does not open for many people. If sign-up itself fails after 516, that is the one reason to take 516 off: first 519, 518 and 517, then 516.

# PLUG FOLLOW-UP: migration 520, and the WhatsApp allowlist fix

Two separate things. Neither needs the other.

## Part 1: migration 520

**Apply it before `plug_enabled` is ever switched on.** It is not in the second or the third round's commit, and neither round needs it. Nothing here is pushed, applied or deployed.

**Do not mix the rounds.** Local main holds 520, so `pnpm db:push` from local main would apply it together with everything before it. Run the second and third rounds only from a copy of their own commits.

| No. | What it does | To undo it | What does not come back |
|---|---|---|---|
| 520 | One order for reward credit: the oldest reward first, then the lower step, then the id. Spending, taking back and ending follow it. No reward and no balance changes when it is applied | Rollback file | Nothing |

- For 520: edge functions, workers, secrets, settings, switches, web and admin: **none**.

### The order, migration 520

1. `select max(version) from supabase_migrations.schema_migrations;` must say `20261211000519`.
2. Run this in the SQL editor. It only reads. All four answers must be `true`. Any `false`: do not push.

   ```sql
   select position('order by vested_at, id for update loop' in pg_get_functiondef('public.plug_reward_spend()'::regprocedure)) > 0 as spend_ready,
          position('x(step, kind, value, needs, friends) order by 1, 2 desc' in pg_get_functiondef('public.plug_refresh(uuid, text)'::regprocedure)) > 0 as take_back_ready,
          position('order by expires_at limit greatest(p_limit, 1)' in pg_get_functiondef('public.plug_run(integer)'::regprocedure)) > 0 as end_ready,
          not enabled as plug_is_off
     from public.feature_switches where key = 'plug_enabled';
   ```

3. `pnpm db:push` from a copy of the commit that holds 520.
4. Run this. Both answers must be `true`.

   ```sql
   select position('order by vested_at, step, id for update loop' in pg_get_functiondef('public.plug_reward_spend()'::regprocedure)) > 0 as spend_done,
          position('order by expires_at, vested_at, step, id' in pg_get_functiondef('public.plug_run(integer)'::regprocedure)) > 0 as end_done;
   ```

## Part 2: the WhatsApp card and the allowlist

**The fault, live since the second round:** the bot compares a number by its digits, the card compared the whole text. A person whose number stands in `WHATSAPP_ALLOWLIST` without the plus got answers from the bot but never saw the card. Nobody saw or got anything they should not.

**The fix:** `process-jobs` makes the list for the database with the bot's own function. The rule for who gets an answer does not change. Scenario 607 has the cases.

| Needs | |
|---|---|
| Migration | **None** |
| `process-jobs` | **Yes, one deploy.** The fix is only there |
| Other functions, workers, secrets, switches, web and admin | None |

- **When:** at any time after the second round. It does not wait for the third round or for 520. Apart from this fix, `process-jobs` is the same as in the second round's commit.
- **How:** from a clean copy of the commit that holds the fix. Do not run `pnpm db:push` there.

  ```powershell
  npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh
  ```

- **Check:** wait ten minutes, then Admin, WhatsApp rollout still shows the reply mode, and a listed tester without the plus sees the card after opening the app again.
- **Go back:** deploy `process-jobs` from the second round's commit. Nothing is lost.
- **Until then:** write each tester's number both ways in `WHATSAPP_ALLOWLIST`, with and without the plus.
- **If the third round goes out later:** it does not deploy `process-jobs`, so the fix stays. Do not deploy `process-jobs` from the second or third round's commit again: that takes the fix out.

---

# ROUND 4: G1 to G9, migrations 520 to 530

**Going out together with round 5: follow "DEPLOY DAY" at the top.** The commit, preflight and order here are only for sending round 4 alone.

Everything on local main after the third round. Nothing here is pushed, applied or deployed. Nothing here changes how money moves.

- **Commit to deploy:** the commit with the one checkout sheet (G8), right after the one with migration 530. This prints it:

  ```powershell
  git log -1 --diff-filter=A --format=%H -- apps/web/playwright.signed-in.config.ts
  ```

- **GitHub main now:** `38484ddc18d9e9c79f5f323c87407936de2361fe`. The new commit comes after it: a normal push, never a forced one.
- **Production database:** at migration 519, checked on 30 December 2026.
- **Not done yet:** the full database check on this commit. Only the scenarios each change affects were run. Step 0 is that check.

## The order, round 4

Work in a clean copy of the commit, not in the folder where other sessions have files. Migrations first, then `process-jobs`, then admin and web.

| Step | Do | You must see |
|---|---|---|
| 0 | In the clean copy, set up as in [VERIFY_FRESH_COPY.md](VERIFY_FRESH_COPY.md): `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. Take a database backup | All pass |
| 1 | Set the switches as in "Switches and secrets, round 4" below | `plug_enabled`, `plug_referral_code_field`, `prize_draw_enabled` and `staged_payout` are off |
| 2 | `select max(version) from supabase_migrations.schema_migrations;` | `20261211000519` |
| 3 | `docs/PREFLIGHT_520_TO_530.sql` in the SQL editor. It only reads | First line `TOTAL: 61 yes, 0 no`. Any "no": do not push |
| 4 | The dry run, command A | Exactly the 11 files 520 to 530, in that order, and nothing else |
| 5 | Command B, in a quiet hour | 11 migrations applied, no error. Then the smoke test "After the migrations" |
| 6 | Command C, then command D, then command E | The smoke test "After process-jobs" |
| 7 | Push the commit to main. Cloudflare builds admin and web from the same push | The smoke test "After admin", then "After web" |

Admin and web do not need each other, so it does not matter which build ends first. To have admin live before web, first pause automatic production deployments of the **web** project in Cloudflare Pages (Settings, Builds), push, check admin, then turn them on again and deploy the same commit there.

A. The dry run:

```powershell
pnpm exec supabase db push --remote --dry-run
```

B. The migrations:

```powershell
pnpm db:push
```

C. The stamp, so the function can say which commit is live. It stops if a bundle is old or `supabase/functions` has uncommitted changes:

```powershell
node scripts/stamp-process-jobs.mjs
```

D. The function:

```powershell
npx supabase functions deploy process-jobs --project-ref krrvatcjgytdbsiyvqyh
```

E. Take the stamp out of the folder again:

```powershell
git checkout -- supabase/functions/process-jobs/build-info.ts
```

**No other Edge Function changed since the third round.** Workers and the scanner: no change. New library: none.

## Smoke tests, round 4

**After the migrations, with the old functions and apps still live**

1. The newest version is `20261211000530`.
2. This gives the four schedules. The refund job must say `false`, the other three `true`:

   ```sql
   select jobname, schedule, active from cron.job
    where jobname in ('askalert-desk-sla-every-minute', 'askalert-plug-track', 'askalert-prize-draw', 'askalert-process-refunds') order by 1;
   ```

3. The live web: sign in, open Requests, one request and Saved vendors. The live admin: Requests, Vendors, the bell and **Health, which now loads**.
4. A message from a phone on the allowlist is answered.

**After process-jobs**

1. The queue goes down in Admin, Health, and the function's log has no error that repeats.
2. From a phone on the allowlist, reply to a chat. A Cancel button comes, and the message goes after about 10 seconds.
3. A chat from the app still reaches WhatsApp.

**After admin**

1. Health opens in about two seconds. "Scheduled jobs" is not red because of refunds: its details say "Off on purpose" beside Process refunds.
2. The dashboard shows numbers for 7 days. Vendors opens as a list, and a vendor's page opens.
3. Requests, "Needs a match": tap anywhere in a row, and the request opens.
4. The number on the bell and beside "Notifications" is the same.

**After web**

1. The sign-up page has no "Have a referral code?" line.
2. Requests shows the new list. An ended request has "Send it again" and no button to select a quote.
3. Saved vendors: "Ask <vendor>" opens a new request for that vendor. Stop at the review, or send it to your own test vendor.
4. The WhatsApp pull-up opens WhatsApp with a message that has a code, and the bot answers "You're all set".

**The next morning:** Health is still green for scheduled jobs, and the first query below gets smaller each day. After about three nights both say 0.

```sql
select (select count(*) from public.watchdog_runs where started_at < now() - interval '15 days') as old_runs,
       (select count(*) from public.audit_log where action in ('watchdog_run', 'watchdog_second_wave', 'watchdog_mark_shortlist', 'watchdog_requeue_outbox')
          and actor = 'system' and payload ->> 'source' = 'watchdog' and created_at < now() - interval '8 days') as old_audit;
```

**Go back:** web and admin first, in Cloudflare. Then `process-jobs`: deploy it from `807c384`, which has the allowlist fix. The database last, from 530 down, one rollback file at a time.

## Switches and secrets, round 4

**These were found ON in production on 30 December 2026, each turned on "For testing". Turn them off before step 2.**

| Switch or secret | Found | Must be | Where |
|---|---|---|---|
| `plug_enabled` | **ON** | **OFF** until the lawyer agrees, 520 is applied and `PLUG_LINK_SECRET` is set | Admin, Usage costs and limits, Plug Track |
| `plug_referral_code_field` | **ON** | **OFF**, the same reasons | The same tab: "Plug Track: referral code box on the sign-up page" |
| `staged_payout` | **ON** | **OFF** until the wording and the fee are approved | Admin, Settings, Features |
| `prize_draw_enabled` | Off | OFF | Admin, Usage costs and limits |
| `club_enabled`, `club_payments` | **ON** | Your decision. The first round's table says OFF until the wording is approved | Admin, Settings, Features |
| `club_dollar_payments`, `club_savings_claims`, `club_uncollected_policy` | Off | OFF | The same |
| `demand_rematch_enabled`, `lead_pricing`, `recruit_tasks_enabled`, `recruiter_rewards_enabled`, `vendor_nominations_enabled`, `places_*` | Off | OFF | The same |
| `window_prompt_enabled` | ON | As it is. It shows the WhatsApp card | The same |
| `ESCROW_ENABLED` | Not set, which means false | Not set | Supabase secrets |
| `payment.escrow_enabled` in `app_settings` (new in 530) | No row, which means off | No row. It only lets the refund status job run | SQL only |
| Refund job `askalert-process-refunds` | **Scheduled, and failing every 5 minutes** | Switched off by 530 | Nothing to do |
| `WHATSAPP_REPLY_MODE` | Set | `allowlist` | Supabase secrets |
| `PLUG_LINK_SECRET`, `PRIZE_WINNER_KEY` | Not set in Supabase | Not needed for this round. Needed before Plug Track and the prize draw | Supabase, and Cloudflare for the first |

No new secret is needed for this round. New settings, all with a safe start value: `relay_undo_seconds` 10 and `direct_request_prompt_hours` 12.

## The live apps with 520 to 530 applied

A test database at 519 was compared with one at 530. No function is gone, none has other arguments, another return type or other access. No existing column changed, and 4 were added to 2 tables. The live apps ignore extra fields in an answer. These functions, which they use directly or through another function, answer in another way:

| Function | What changes for the live apps |
|---|---|
| `request_create` | Nothing. It reads a new field that only the new web app sends |
| `buyer_request_more_vendors`, `create_vendor_lead`, `admin_add_request_vendor`, `supply_hard_stops` | A request for one vendor only (today: a "Book me" link) stays with that vendor until it is opened. Staff who add another vendor are refused, and the old admin shows its general message |
| `buyer_saved_vendors` | A saved vendor who is paused stays on the list. The old web shows the card without saying so |
| `buyer_request_vendors`, `vendor_public_page`, `admin_person_cards` | Extra fields, which the old apps ignore |
| Accepting a quote | An ended request is refused with `request_ended`. The old web says "We could not start checkout (request_ended)". Nothing is booked or charged |
| `admin_health_overview`, `admin_list_notifications`, `admin_whatsapp_undelivered` | The same shape, faster. The old Health page says "On time" or "Not run yet" for the refund job, because it does not know "Off on purpose" |

So nothing had to be changed for them. Between steps 5 and 7 keep it short all the same.

## Migrations, round 4 (11)

| No. | Part | What it does | To undo it | What does not come back |
|---|---|---|---|---|
| 520 | Plug follow-up | One order for reward credit: the oldest first. See the section above | Rollback file | Nothing |
| 521 | G1 | One-time codes for the WhatsApp pull-up. Seconds to cancel a chat message typed on WhatsApp. Setting `relay_undo_seconds` (10, from 0 to 30) | Rollback file | Unused codes, and the record of taps that opened a window |
| 522 | G2 | The staff page of one person also gets the membership ID | Rollback file | Nothing is lost |
| 523 | G3 | A request that ran out of time refuses a quote, in the app, at checkout and on WhatsApp | Rollback file | The fault comes back: an ended request can be booked |
| 524 | G4 | Ask one vendor: the request goes to that vendor only, and the buyer can open it to others later. Setting `direct_request_prompt_hours` (12, from 1 to 72). A job every 10 minutes, `askalert-direct-requests`, sends the one notice | Rollback file | Which requests were for one vendor only, so they become normal requests |
| 525 | G5 | The admin vendor list and page: one light list with counts, a summary, the vendor's own payments, leads, requests and bookings, internal notes, and history. An index on bookings by vendor | Rollback file | The staff notes. Copy `vendor_notes` first if they matter |
| 526 | G6 | The admin dashboard: a small table of counts per day, two jobs that fill it (each hour at minute 7, each night at 23:40 UTC), eight date indexes, and the read function. It fills the last 60 days once while it is applied | Rollback file | Only counts, which can be counted again |
| 527 | G7 | The Health page answers again: it keeps a short note of each scheduled job's last run (`schedule_runs`) and no longer reads the whole history. One broken area no longer blanks the page. Failure notices say what failed, how often, when and why, and repeats are one notice. The list of failed messages. A lighter list behind the bell | Rollback file | The page stops loading again. The count and first time on failure notices |
| 528 | G7 | A job, `askalert-run-history-cleanup`, every 5 minutes from 3:00 to 3:55 in Lagos. It deletes the scheduler's run history and network replies over 2 days old, 5,000 at a time | Rollback file | The old log rows. Apply 527 first, so Health keeps its own note |
| 529 | After G7 | The watchdog no longer tries and logs every stuck request each minute. It asks a waiting second group of vendors at most once an hour, and logs only when it sent something | Rollback file | About 24,000 log rows a day come back |
| 530 | G9 | The desk check every 5 minutes, Plug Track and the prize draw every 15. The refund job is switched off, ends quietly while escrow is off, and Health says "Off on purpose". The nightly cleanup also deletes `watchdog_runs` over 14 days and the watchdog's own audit rows over 7 days. On 30 December that was 16,309 and 173,495 rows | Rollback file | The deleted log rows. The refund job is removed, not put back: its old command failed at every run |

## Functions and apps

| What | Part | Why |
|---|---|---|
| `process-jobs` | G1 | Reads the code, holds the message, and waits for it. It also holds the allowlist fix of the Plug follow-up, part 2 |
| Web | G1 | The pull-up asks for a code and opens WhatsApp with the new message |
| Admin | G1 | Settings, WhatsApp first contact: the text of "You're all set" |
| Web and admin | G2 | The WhatsApp card and pull-up, the ID chips, "Check it's you". They work before 522 too: the membership ID just does not show in Admin |
| `process-jobs` | G9 | No longer runs the desk check itself each minute. Its own schedule does it every 5 minutes |
| `process-jobs` | G7 | Keeps the number WhatsApp gives with an error we do not know. The same deploy as G1 |
| Admin | G7 | The Health page, the failed messages, the notices, and a bell that looks every 45 seconds and not every 5. **Apply 527 first.** Without it, a tapped reason says "Could not read this part" |
| Admin | After G7 | A request whose search never started opens, and the whole row in Needs a match is a link. No migration needed |
| Web | G7 | An open booking and an open chat stop asking while the tab is hidden |
| Admin | G6 | The new dashboard, now also open to finance with money figures only. **Apply 526 first** |
| Admin | G5 | The new vendor list and page. **Apply 525 first.** Without it they say they did not load |
| Web | G4 | Saved vendors, "Ask <vendor>", "Send to more vendors" and the vendor page. **Apply 524 first.** Without it the Ask buttons say "Not available now" |
| Web | G3 | The Requests list, Send it again, the drafts card and the request steps. They work before 523 too: an ended request already hides the button | 

- **Between the steps:** with 521 applied and the old `process-jobs`, chat works as today. With the new `process-jobs` and no 521, chat works as today and the pull-up's message is answered with "That link has expired".
- **Deploy `process-jobs` before the web app.** The old bot does not know the new message and would pass it on to a chat.
- **An app left open from before** still sends "Hi" until it is opened again. That behaves as today.

## Settings to look at

| Setting | Where | Default |
|---|---|---|
| Time to cancel a WhatsApp message before it goes | Admin, Usage costs and limits, Chat | 10 seconds. 0 means it goes at once, with no Cancel button |
| Answer when someone turns WhatsApp alerts on | Admin, Settings, WhatsApp first contact | "You're all set ✓ AskAlert can message you here for the next 24 hours." |

# ROUND 5: templates, the WhatsApp Channel, and the Plug Track and Prize Draw pages, migrations 531 to 535

**Going out together with round 4: follow "DEPLOY DAY" at the top.** The commit, preflight and order here are only for sending round 5 alone, after round 4 is live and its smoke tests pass. Nothing here is pushed, applied or deployed. Nothing here changes how money moves, how credit is earned or spent, or how the prize draw works.

- **Commit to deploy:** the last commit of this round. This prints it:

  ```powershell
  git log -1 --diff-filter=A --format=%H -- docs/PREFLIGHT_531_TO_535.sql
  ```

- **Production database before this round:** at migration 530.
- **Not done yet:** the full database check on this commit. Only the scenarios each change affects were run. Step 0 is that check.

## The order, round 5

The commands A to E are the same as in round 4.

| Step | Do | You must see |
|---|---|---|
| 0 | In a clean copy of the commit: `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. Take a database backup | All pass |
| 1 | `select max(version) from supabase_migrations.schema_migrations;` | `20261211000530` |
| 2 | `docs/PREFLIGHT_531_TO_535.sql` in the SQL editor. It only reads | First line `TOTAL: 23 yes, 0 no`. Any "no": do not push |
| 3 | The dry run, command A | Exactly the 5 files 531 to 535 |
| 4 | Command B, in a quiet hour | 5 migrations applied, no error |
| 5 | Commands C, D and E for `process-jobs` | The version on the Health page is the new commit |
| 6 | Push the commit to main. Cloudflare builds admin and web | The checks in docs/BROWSER_CHECKLIST.md: C01 to C10 and P01 to P10 |

**Migrations before the web app.** The new Plug Track page needs 534: without it, it says that it could not load. The old page works with 534.

## Migrations, round 5 (5)

| No. | What it does | To undo it | What does not come back |
|---|---|---|---|
| 531 | The final wording of 20 WhatsApp templates, as drafts. The live ones keep being used until Meta approves the new ones, then the change is by itself | Rollback file | The new drafts |
| 532 | The WhatsApp Channel: the two links, the switch `channel_enabled` (off), click counts per day, one invitation for each person | Rollback file | The links, the counts and who was invited |
| 533 | Numbers for the weekly Channel post, with small counts hidden | Rollback file | Nothing |
| 534 | Plug Track: amounts and dates for the new page, and the share words with their editor in Admin | Rollback file, and the older web app first | Share words changed in Admin |
| 535 | One read for the new Prize Draw page | Rollback file, and the older web app first | Nothing |

## Functions, apps, secrets and switches, round 5

| What | Why |
|---|---|
| `process-jobs` | The new template wording, and the one Channel invitation after the first saved request |
| Admin | Settings, Community and Channel. Growth, Channel post helper. Usage costs, Plug Track: the share words |
| Web | `/channel/` and `/community/`, the Channel cards and links, the new Plug Track page, the new `/app/prize-draw/` and `/vendor/prize-draw/`, and "Check it on this phone" on the public results page |

- No new secret and no new library.
- `channel_enabled` starts off. A super admin turns it on after the Channel exists. See [CHANNEL_RUNBOOK.md](CHANNEL_RUNBOOK.md).
- `prize_draw_enabled` stays off. `PRIZE_WINNER_KEY` is not needed yet.
- No template is sent to Meta by the deploy. See [META_TEMPLATE_SUBMISSION.md](META_TEMPLATE_SUBMISSION.md).
- New public functions, on the allow list with a reason: `channel_public` and `channel_click`.

# ROUND 6: late payments, migration 536

**After rounds 4 and 5 are live and their checks passed.** Nothing here is pushed, applied or deployed. This round changes when a payment is marked paid, failed or closed, and when a payout waits. It changes no fee, payout or refund amount.

- **Commit to deploy.** This prints it:

  ```powershell
  git log -1 --diff-filter=A --format=%H -- docs/PREFLIGHT_536.sql
  ```

- **Production database before this round:** at migration 535.
- **Not done yet:** the full database check on this commit, and the test of the end time of a payment page with the test key ([LATE_PAYMENT_RUNBOOK.md](LATE_PAYMENT_RUNBOOK.md), part 4).

## The order, round 6

Do it in one quiet hour, steps 4 to 6 straight after each other. Between them, a buyer who opened a payment page and then wants to change the payment is refused with a general message. Paying itself keeps working.

| Step | Do | You must see |
|---|---|---|
| 0 | In a clean copy of the commit: `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. Take a database backup | All pass |
| 1 | `select max(version) from supabase_migrations.schema_migrations;` | `20261211000535` |
| 2 | `docs/PREFLIGHT_536.sql` in the SQL editor. It only reads | First line `TOTAL: 26 yes, 0 no`. Any "no": do not push |
| 3 | Dry run: `pnpm exec supabase db push --remote --dry-run` | Exactly one file, `20261211000536_late_payments.sql` |
| 4 | The migration: `pnpm exec supabase db push --remote` | Applied, no error |
| 5 | The functions, below | All deployed, and Health shows no new problem |
| 6 | Push the commit to main. Cloudflare builds admin and web | L01 to L06 in [BROWSER_CHECKLIST.md](BROWSER_CHECKLIST.md) |

```powershell
npx supabase functions deploy check-payment-link initiate-payment --project-ref krrvatcjgytdbsiyvqyh
```

| Function | Why |
|---|---|
| `check-payment-link` | **New.** Asks Flutterwave whether an old payment page was paid, and closes it. Signed-in buyers only, for their own payment |
| `initiate-payment` | One page for two taps, an older page is checked and closed first, and every page has an end time |

- `process-jobs`, `verify-payment` and `reconcile-payment` need no deploy. The database decides what a late charge means.
- No new secret, library or switch.

**To undo it:** put the older web app and `initiate-payment` back first, then run the rollback file. The list of late payments and of bookings paid twice is lost, so it must be empty first.

# ROUND 7: test fixes, account states, trust, announcements, Admin mail, the blog, new home screens, editable limits, refund status, refund words and the new Account, vendor profile and Ivy Club screens, the plan rule for Export and the public Export and Import pages, the changes an approved vendor makes, background jobs and load, and the Audit log page, migrations 537 to 554

Nothing here is pushed, applied or deployed. Nothing here changes a price, a fee, a payout or a refund amount. With `trust_enforce` on, a reward or a payout of a flagged account can wait for a person to look; that switch is off.

- **Commit to deploy.** This prints it:

  ```powershell
  git rev-parse main
  ```

- **Processing fee.** After this deploy, new payments keep the rule that is set when they are made. The owner's rule is that the processing fee is never refunded, so "Refund includes the processing fee" stays unticked. Never leave it ticked.
- **Production database before this round:** at migration 536.
- **Not done yet:** the full database check on this commit.

## The order, round 7

| Step | Do | You must see |
|---|---|---|
| 0 | In a clean copy of the commit: `pnpm verify:db`, `node scripts/mock-guard.mjs --force`, `node scripts/check-bundles.mjs`, `pnpm build`. There is no automatic backup on the Free plan: export payments, refunds, vendor_profiles and profiles to CSV files from the Table Editor first | All pass |
| 1 | `select max(version) from supabase_migrations.schema_migrations;` | `20261211000536` |
| 2 | `docs/PREFLIGHT_537_TO_554.sql` in the SQL editor. It only reads | First line `TOTAL: 291 yes, 0 no`. Any "no": do not push |
| 3 | Dry run: `pnpm exec supabase db push --remote --dry-run` | Exactly eighteen files, 537 to 554 |
| 4 | The migrations: `pnpm exec supabase db push --remote` | Applied, no error |
| 5 | The functions, below | All deployed, and Health shows no new problem |
| 6 | In Cloudflare, check that the web app has `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `NEXT_PUBLIC_SITE_URL` as variables of the running site too, not only of the build. The blog, /export and /import pages read them on each visit | The three names are there for Production |
| 7 | Push the commit to main. Cloudflare builds admin and web | The checks "after 537", "after 543", "after 545", "after 549", "after 551", "after 552", "after 553" and "after 554" in [BROWSER_CHECKLIST.md](BROWSER_CHECKLIST.md) |

```powershell
npx supabase functions deploy check-payment-link initiate-payment refund-payment account-security auth-sign-in vendor-bank unsubscribe admin-staff process-jobs --project-ref krrvatcjgytdbsiyvqyh
```

| Function | Why |
|---|---|
| `process-jobs` | Sends Admin mail and announcements on WhatsApp, and leaves written dates alone when it hides phone numbers. Reads refund messages in both layouts and tries again when Flutterwave is away |
| `check-payment-link`, `initiate-payment` | Round 6. They did not change after it: deploying them again is harmless if round 6 already did it |
| `refund-payment` | Check status: the real reason on a failure, one log line for each Flutterwave call, and an answer that is not 200 when it fails |
| `account-security`, `auth-sign-in`, `vendor-bank` | Note a sign-in or a bank change as a trust signal, only while `trust_enabled` is on |
| `unsubscribe` | Knows the new "Offers and news" group |
| `admin-staff` | Knows the new role, content writer |

## Migrations, round 7 (18)

| Number | What | Rollback loses |
|---|---|---|
| 537 | The test fixes: four settings that could not be saved, share words with no city, plurals | The saved area name |
| 538 | Suspend, ban, restore, pause one feature, appeals | The decisions and appeals, so a suspended person can use the app again |
| 539 | Trust signals, flags, Trust center | The signals and flags |
| 540 | Announcements, "Offers and news" | The announcements and who closed them |
| 541 | Admin mail | The sent list. The copies in the audit log stay |
| 542 | The blog and the content writer role | The posts, and the staff access of every content writer |
| 543 | A date or a time in a message is no longer hidden as "[number hidden]" | Nothing |
| 544 | The limits of 537 to 543 become settings, each with help, a default and Reset to default | The changed values of the settings that were not in Admin before. The mail, announcement and trust numbers are put back in their old place |
| 545 | Refund status: the last error, late refunds marked, a refund message found by our reference. Status only, no amount | The last error text |
| 546 | The refund rule is saved on each payment, and every text about refunds and the processing fee follows it | The saved rule of each payment; the texts read the live setting again |
| 547 | The app can read the real quiet hours and offers limit; a switch for the old Rate cards page | Nothing |
| 548 | The city of the Ivy Club hub is a setting | The saved name |
| 549 | The staff list of Export interest, its permission, and the one in-app notice | Who has the permission, and who was told. Do not send the notice again after a second apply |
| 550 | Once Export is open, joining it and showing products there needs an active, paid vendor plan. Two switches, both off | Which vendor owns which Export product |
| 551 | The public read behind /export and /import, Export for buyers in the app, the state a product comes from. Four switches, all off | Who asked to be told when Export opens |
| 552 | What an approved vendor changes (legal name, business name, address, RC number) is listed for staff to review. A server limit on service areas, a setting. The in-app notice that tells buyers Export is open, switch off. The Export card no longer says "Verified" | The list of changes and who reviewed them, and which buyers were told. Do not send the notice again after a second apply |
| 553 | Background jobs and load: the health check reads each waiting payment's messages once, the watchdog writes one row for one second group, the nightly cleanup works in small steps, and its days (repeated system rows: 7, from 3 to 90) and the Admin refresh time are settings. The old test notice function no longer names a schema that does not exist. Admin, Health has a tool that removes repeated system rows after a preview. No money, no detection and no notification time changes | The changed values of the settings. Rows that staff removed with the tool do not come back |
| 554 | The Audit log page reads 50 entries at a time with filters on the server. One small index. It writes, changes and deletes nothing | Nothing. Put the older admin app back first |

- New scheduled jobs, all light: account cleanup (Sunday), trust run (every 10 minutes), trust, mail and blog cleanup (nightly), announcements (every 2 minutes), blog publish (every 5 minutes). Each ends at once when its switch is off or there is nothing to do.
- Running 537 back leaves four functions with the corrected `where`, on purpose: production refuses an update without one.

- **544 and the apps belong together.** Between the migrations and the new admin app, the old Save buttons of the Mail, Announcements and Trust settings give an error. Nothing else is affected.
- **The refund timer `askalert-process-refunds` stays off.** 553 does not switch it on. Before real refunds are sent by themselves, ask the owner first.
- **The clean-up of repeated rows is not part of the deploy.** A super admin runs it from Admin, Health, when they want to. Rows written by people are never in it. The space is used again by new rows; the size shown for the database does not get smaller at once.
- **546 to 554 before the web and admin apps.** The new screens read fields that these files make.
- **545 before `refund-payment` and `process-jobs`.** The new functions send the reason of a failed check to a database function that 545 makes. The old functions keep working after 545.
- **In Flutterwave test mode** a refund with the plain status "completed" is now Done. In live mode it still is not: there it means accepted, not paid out.

## Switches, secrets and settings, round 7

| Switch | At deploy | Before it goes on |
|---|---|---|
| `account_enforcement` | off | [ACCOUNT_STATES.md](ACCOUNT_STATES.md), and a line in the Terms |
| `trust_enabled` | off | [TRUST_SIGNALS.md](TRUST_SIGNALS.md), and the Privacy page must say what is collected |
| `trust_enforce` | off | Two weeks or more of watching first |
| `announcements_enabled` | off | Nothing for a bell notice or a banner |
| `admin_mail_enabled` | off | The company address in Admin mail, settings. Mail with offers also needs the `UNSUBSCRIBE_SECRET` secret |
| `vendor_rate_cards_page` | off | Leave it off: that page never saved anything |
| `export_open_notice` | off | Export must really be open, and the vendor page must no longer say "Coming soon" |
| `export_open_buyer_notice` | off | Export must really be open, with products buyers can order |
| `blog_enabled` | off | A first post, and step 6 above |
| `export_open` | off | Leave it off: the pages where vendors list products are not built |
| `export_requires_plan` | off | On before `export_open` |
| `buyer_home_export_section` | off | Real Export products with pictures and a state |
| `public_export_page`, `public_import_page` | off | `club_enabled` on, step 6 above, and the lawyer list, part H17 |
| `public_home_export_import_sections` | off | The two pages on first, or its links are missing |

- No new library. The legal items are in [LEGAL_WORDING_NEEDED.md](LEGAL_WORDING_NEEDED.md), "Round 7".

**To undo it:** switch the new switches off first. Then put the older web and admin apps and the nine functions back, then run the rollback files from 554 down to 537.

# ROUND 8: the public website, migration 555 (H22)

Nothing here changes a price, a fee, a payment or a payment state.

## ROUND 8, THE ONE LIST: both parts together, migrations 555 to 563

**Use this list.** The sections after it explain each part. Where they differ, this list counts. Nothing is pushed, applied or deployed yet.

**Commit to deploy:** `ROUND_8_HASH`. Push it, and make the deploy folder from it. Inside the deploy folder this file says `ROUND_8@HASH` in its place, because a commit cannot hold its own hash: use the copy in the main folder. The app is the same as in `076208b554ecfe76d99c1f71217a2b8e0a9fd565` plus one file, the redirect `apps/web/functions/app/request.ts`. The other commits between them change documents and tests only, and the one commit after it changes only this file. It comes after GitHub main, `a24a420c9a35269a241411bbf09c66e7420d4878`: a normal push, never a forced one.

**Checked in a new clean copy of `076208b554ecfe76d99c1f71217a2b8e0a9fd565`, on 2 January 2027. Every app, package, migration and Supabase function file is the same in the commit to deploy, except the one redirect file:**

- `pnpm build --force`: the website, the admin app and all packages built, 19 of 19, nothing taken from an earlier build. With test addresses (`https://demo.supabase.test`), not the real ones.
- `node scripts/mock-guard.mjs --force`: no offenders. `node scripts/check-bundles.mjs`: up to date.
- `pnpm verify:db`: all 413 scenario files ran, in two parts (140, then the other 273), because the first run stopped at file 351. 8 tests failed and 2 files could not load. All of them are tests that older changes left behind, and none is a fault in the app.
- Eight test files and one list were corrected, with one new test for two-factor on the security page. The ten files this touches then ran again and all 60 tests passed. **They are in the commit to deploy.** The full check was not run again from the start after that. Nothing in `apps`, `packages` or `supabase` was changed for it.
- The redirect, in the same clean copy: the web build and web lint passed, and the new test of every WhatsApp button address passed on the built site (11 of 11). In Cloudflare's local Pages server `/app/request` opened the list of requests, `/app/request?id=` opened that request, and the pages under `/app/request/` were not touched.
- Not done: production itself (the two SQL files below are for that), the phone checks, and a build with the real addresses, which Cloudflare does.

Do the steps in one quiet hour. If a step does not show what it must, stop there. The two SQL files are in the commit to deploy: open them from the deploy folder.

| Step | Do | You must see |
|---|---|---|
| 1 | Save CSV copies of payments, refunds, vendor_profiles, profiles and posts from the Table Editor. The Free plan has no backup | The files open |
| 2 | The commands under A: make the deploy folder | `git rev-parse HEAD` shows `ROUND_8_HASH` |
| 3 | [PREFLIGHT_555_TO_563.sql](PREFLIGHT_555_TO_563.sql) in the SQL editor. It only reads | First line `TOTAL: 236 yes, 0 no`. Any "no": stop |
| 4 | Command B, the dry run | Exactly the nine files below, and nothing else |
| 5 | Command C, the migrations | Nine applied, no error |
| 6 | [PREFLIGHT_555_TO_563_AFTER.sql](PREFLIGHT_555_TO_563_AFTER.sql). It only reads. Run it before any switch goes on | First line `TOTAL: 244 yes, 0 no` |
| 7 | Commands D, E and F, the functions | 14 deployed. Admin, Health shows `HASH_SHORT` for `process-jobs` |
| 8 | Command G, the Worker | Deployed. Then one Flutterwave test message and one WhatsApp message still come in |
| 9 | Check the Cloudflare variables under "Secrets and variables" | The values there |
| 10 | Command H, the push. Cloudflare builds admin and web | Both builds are green |
| 10b | After the web build is green, open `https://www.askalert.com/app/request` and `https://askalert.com/app/request` | Both open "Requests", or sign-in first. Not "404" |
| 11 | Supabase, Authentication, Hooks, "Before user created": choose the Postgres function `hook_before_user_created`. Then make one new test account | The account is made. If not, take the hook off again |
| 12 | The switches: the query under "All new switches" | Ten off, one on |
| 13 | "Phone checks, round 8" | As written there |

A. Make the deploy folder. The first command runs from the main folder, all the others in this list from `C:\deploy8`:

```powershell
git worktree add --detach C:\deploy8 ROUND_8_HASH
```

```powershell
Set-Location C:\deploy8
```

```powershell
pnpm install --frozen-lockfile
```

```powershell
git rev-parse HEAD
```

A new folder is not connected to Supabase yet. Connect it once. If it asks for the database password, type it yourself:

```powershell
pnpm exec supabase link --project-ref krrvatcjgytdbsiyvqyh
```

B. The dry run:

```powershell
pnpm exec supabase db push --remote --dry-run
```

1. `20261211000555_public_website.sql`
2. `20261211000556_refund_status_words.sql`
3. `20261211000557_account_notices.sql`
4. `20261211000558_mail_fields_support_badge.sql`
5. `20261211000559_blog_manager_and_seo.sql`
6. `20261211000560_security_monitoring.sql`
7. `20261211000561_staff_profile_and_push.sql`
8. `20261211000562_window_reminder.sql`
9. `20261211000563_popup_behaviour.sql`

C. The migrations:

```powershell
pnpm exec supabase db push --remote
```

D. The stamp, so that Health can say which commit is live:

```powershell
node scripts/stamp-process-jobs.mjs
```

E. All 14 functions, in one command:

```powershell
npx supabase functions deploy account-security admin-push admin-staff auth-recovery auth-sign-in ingest-webhook newsletter process-jobs refund-payment send-auth-email send-push send-vendor-status-email unsubscribe vendor-bank --project-ref krrvatcjgytdbsiyvqyh
```

F. Take the stamp out of the folder again:

```powershell
git checkout -- supabase/functions/process-jobs/build-info.ts
```

G. The Worker:

```powershell
pnpm --filter @askalert/edge-webhooks run deploy
```

H. The push. It sends exactly this commit, not the newest one on main:

```powershell
git push origin ROUND_8_HASH:refs/heads/main
```

`admin-push` and `newsletter` are new. Which functions need no sign-in check is set in `supabase/config.toml`, so the command needs no extra word. Ten are in the list because their own code or the code they share changed; `admin-staff`, `send-auth-email`, `send-vendor-status-email` and `vendor-bank` only get the new email footer.

## Secrets and variables, round 8

Names only. Never paste a value in a chat. This shows which names are set, not their values:

```powershell
npx supabase secrets list --project-ref krrvatcjgytdbsiyvqyh
```

| Name | Where | Needed before | Note |
|---|---|---|---|
| `ADMIN_VAPID_PUBLIC`, `ADMIN_VAPID_PRIVATE` | Supabase | `admin_push_enabled` | New. Commands below. Set both from the same pair, once: new keys cut off every device that is already on |
| `CRON_SHARED_SECRET` | Supabase | `admin_push_enabled` | Set already, the jobs use it. Do not change it |
| `UNSUBSCRIBE_SECRET` | Supabase | `newsletter_enabled` | Only if the list does not show it. Do not change one that is set: links in sent emails would stop working |
| `RESEND_API_KEY` or `BREVO_API_KEY` | Supabase | `newsletter_enabled` | One is enough. Login emails use them today |
| `PUBLIC_SITE_URL` | Supabase | `newsletter_enabled` | Not a secret. The public address with https. Without it the newsletter links go to `https://www.askalert.com` |
| `TURNSTILE_SECRET_KEY` | Supabase | The push (step 10) | Must belong to the same Turnstile widget as the next row, or staff may not get past the robot check |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Pages, admin and web | The push | Staff sign-in and the newsletter box use it |
| `NEXT_PUBLIC_SITE_URL` | Cloudflare Pages, web, for the build and the running site | The push | The public domain, with https. It was `askalert.pages.dev` |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Cloudflare Pages, web, for the running site too | `site_seo_enabled`, `newsletter_enabled` | The same as in round 7 |

The other new switches need no secret. The Worker needs no new one.

Make the pair of keys for push notices. It prints them in your own terminal only:

```powershell
npx web-push generate-vapid-keys
```

Then set each one. What you paste is not shown:

```powershell
$s = Read-Host "Paste ADMIN_VAPID_PUBLIC" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "ADMIN_VAPID_PUBLIC=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

```powershell
$s = Read-Host "Paste ADMIN_VAPID_PRIVATE" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "ADMIN_VAPID_PRIVATE=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

The same way for the unsubscribe secret, **only if it is not in the list**. Use a long random value:

```powershell
$s = Read-Host "Paste UNSUBSCRIBE_SECRET" -AsSecureString; $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); npx supabase secrets set "UNSUBSCRIBE_SECRET=$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))" --project-ref krrvatcjgytdbsiyvqyh; [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); Remove-Variable s, p
```

Close the terminal afterwards.

## All new switches, round 8

Eleven. Ten are off. **`contact_draft_banner` is on, on purpose:** it keeps the DRAFT notice that is on the Contact page today. This only reads:

```sql
select key, enabled from public.feature_switches
 where key in ('floating_whatsapp_enabled', 'install_prompt_enabled', 'newsletter_enabled', 'buyer_banner_art', 'contact_draft_banner', 'site_seo_enabled',
   'site_analytics_enabled', 'security_monitor_enabled', 'security_auto_block_enabled', 'admin_push_enabled', 'whatsapp_window_reminder_enabled') order by key;
```

| Name to check | After the deploy | Before it goes on |
|---|---|---|
| `floating_whatsapp_enabled` | off | The WhatsApp number in Admin, Settings, Website |
| `install_prompt_enabled` | off | Nothing |
| `newsletter_enabled` | off | The secrets above, the company address, and the Privacy question in LEGAL_WORDING_NEEDED.md. Use "Check and turn on" |
| `buyer_banner_art` | off | Nothing |
| `contact_draft_banner` | **on** | Turn it off when the contact details are final |
| `site_seo_enabled` | off | The titles and descriptions in Admin, SEO |
| `site_analytics_enabled` | off | The Google Analytics id, and the Privacy question in LEGAL_WORDING_NEEDED.md |
| `security_monitor_enabled` | off | The retention line in the Privacy page (90 days). It only watches |
| `security_auto_block_enabled` | off | A few weeks of watching, your own address and device under Security, Staff allowlist, and a detector set to "Block by itself" |
| `admin_push_enabled` | off | The two `ADMIN_VAPID` keys |
| `whatsapp_window_reminder_enabled` | off | The cost, see "What a WhatsApp reminder costs" |

These have **no switch** and work at once after the deploy: account notices, the Appeals number, the refund words, merge fields in Mail, Trash and categories for posts, the staff profile, and the popup settings.

## Phone checks, round 8

On a real phone, in light and in dark. Sideways scrolling is a fault on every page.

| Step | What | Who | Do | You should see |
|---|---|---|---|---|
| W01 | Popup | Super admin, then a test buyer | Admin, Announcements, New announcement, shown as a popup, with a picture. Press "Send test to me" first, then publish it to the test buyer only | The popup fits the screen, the whole picture shows, and Close works. After closing, it comes back only as often as you set |
| W02 | Security bell | Super admin | Turn `security_monitor_enabled` on. Open the shield at the top and press "Enable alert sound". On another device, type a wrong password several times | The button goes away. Within a minute the number on the shield goes up and your sound plays once |
| W03 | The same | Operations, without the security permission | Look at the top of Admin | No shield, and no Security in the menu |
| W04 | Staff profile | Any member of staff | My profile: add a photo, change the name, press "Enable alert sound and listen" | The photo and name show in the top bar, and you hear the security sound. The list of signed-in devices names this phone |
| W05 | Push to staff | The same | After the keys: turn `admin_push_enabled` on, then My profile, Alerts, "Turn on for this device", "Send test push" | The notice arrives with the screen locked. On an iPhone, first add Admin to the Home Screen |
| W06 | WhatsApp window reminder | Test buyer, a number on the allowlist | Turn `whatsapp_window_reminder_enabled` on. Send the bot one message, then nothing for 22 hours | About two hours before the window closes, one message with "Keep chat open" and "Stop reminders". A tap on the first answers "Done" with a time tomorrow. Turn the switch off again if the cost is not decided |
| W07 | Refund words | Finance or super admin | Admin, Payments, the refund list: open refund 128358 and press "Check status" **once**. Do not retry or send a refund | Plain words on what Flutterwave said, and the saved messages from Flutterwave when it does not find the refund. No amount and no state changes by itself |
| W08 | Account notices | A test account | In Admin, suspend the test account with a reason, then restore it | Each step gives one notice on the person's bell, and one on your Admin bell |
| W09 | Appeals number | The test account, then staff | Suspend it again and send an appeal from the phone. Open the Admin menu | A number beside Appeals. It goes after you open the page. Decide the appeal: the person gets the answer |
| W10 | Merge fields in Mail | Staff who may send mail | Admin, Mail, New email: tap a field under "Merge fields", fill "If we do not have it, write", press "Preview", then "Send test to me" | The name, not the code in brackets, in the preview and in the email |
| W11 | Blog, delete | Super admin | Move a test post to Trash, put it back, move it again, then "Delete for good" | It leaves the public blog at the first step, and comes back at the second. The last step asks first |
| W12 | Blog, categories | Super admin | Make a category, give it to the test post, then delete it and choose where its posts go | The filter on /blog/ has the new name; then the post is in the other category |
| W13 | SEO page | Super admin | Admin, SEO: read "SEO health", change one title, save. Then turn `site_seo_enabled` on and open that page | The public page has the new title. With the switch off, the old one |
| W14 | Staff sign-in | Each member of staff | Sign out and in again | It works, and one "new device" email comes |

## Undo, round 8

1. Turn the new switches off. Take the hook of step 11 off.
2. Put the older web and admin apps, the functions and the Worker back.
3. Save the subscriber list and the posts as CSV. The rollbacks delete the subscriber list, the website settings, the security log and blocks, the staff push devices, and the blog's trash, categories and SEO fields.
4. Run in the SQL editor, in this order:

   1. `supabase/rollbacks/20261211000563_popup_behaviour.down.sql`
   2. `supabase/rollbacks/20261211000562_window_reminder.down.sql`
   3. `supabase/rollbacks/20261211000561_staff_profile_and_push.down.sql`
   4. `supabase/rollbacks/20261211000560_security_monitoring.down.sql`
   5. `supabase/rollbacks/20261211000559_blog_manager_and_seo.down.sql`
   6. `supabase/rollbacks/20261211000558_mail_fields_support_badge.down.sql`
   7. `supabase/rollbacks/20261211000557_account_notices.down.sql`
   8. `supabase/rollbacks/20261211000556_refund_status_words.down.sql`
   9. `supabase/rollbacks/20261211000555_public_website.down.sql`

5. Tell Supabase that they are gone:

   ```powershell
   pnpm exec supabase migration repair --status reverted 20261211000555 20261211000556 20261211000557 20261211000558 20261211000559 20261211000560 20261211000561 20261211000562 20261211000563
   ```

6. Run PREFLIGHT_555_TO_563.sql again. It must say `TOTAL: 235 yes, 1 no`. The one "no" is the picture folder `staff-photos`, which stays so that no photo is lost. That is harmless, and 555 to 563 can be applied again. Without step 5 it says `233 yes, 3 no`.

## Notes on the order, first part

The steps to follow are in "THE ONE LIST" above.

1. Apply 555. It needs 554 first. It adds the five switches, the website settings, the subscriber list and their functions.
2. Deploy the functions `newsletter` (new, no sign-in check: `verify_jwt = false`) and `unsubscribe`. Deploy `process-jobs`, `send-auth-email` and the other functions that send email as well: the email footer now says "Lagos, Nigeria".
3. In Cloudflare Pages, set `NEXT_PUBLIC_SITE_URL` of the web app to the public domain. It is `askalert.pages.dev` today, and that address is in the live share links, the canonical links and the sitemap.
4. Deploy the web and admin apps by pushing `ROUND_8_HASH`, as above. The blog file `/blog/latest.json` now also says whether the blog is on; the menu reads it.
5. Choose one address, with or without `www`, and redirect the other to it in Cloudflare. Both answer today.
6. Admin, Settings, Website: type the contact details. An empty field is not shown.
7. Paste the four files of `supabase/templates` into the Supabase dashboard (the footer has the comma now).

Import, Export and Blog join the public menu and footer only while `public_import_page`, `public_export_page` and `blog_enabled` are on.

## Files made by scripts, round 8

- `pnpm shots:site` makes the six app pictures of the homepage from demo data. Run it again whenever the home, offers, payment, chat, booking or leads screen changes, and look at the pictures before the commit.
- `pnpm og:build` makes the share pictures. When they change, raise the `-v2` in the file names and in `apps/web/src/lib/share-image.ts`, because WhatsApp and others keep old pictures.
- `pnpm audit:site` needs Lighthouse, which is not installed.

**To undo it:** switch the new switches off, put the older web and admin apps and functions back, then run the rollback file of 555. That deletes the subscriber list, so save it first.

# ROUND 8, second part: H23 to H26, migrations 556 to 563

It goes out together with the first part: one `pnpm db:push` takes 555 to 563. Nothing here changes a price, a fee, a payment or a payment state. The refund part only reads what Flutterwave already told us.

| Migration | What it adds |
|---|---|
| 556 | The words and the saved facts for a refund check |
| 557 | Account notices on both bells, the Appeals number |
| 558 | Fields for Admin mail, the number on the Support button |
| 559 | Blog trash, categories, search, SEO |
| 560 | Security log, detectors, blocks |
| 561 | Staff profile, photos, signed-in devices, admin push |
| 562 | The reminder before the WhatsApp window closes |
| 563 | How a popup behaves, and its type |

## Notes on the order, second part

The steps to follow are in "THE ONE LIST" above.

1. Apply 555 to 563.
2. Deploy the functions: `refund-payment`, `process-jobs`, `auth-sign-in`, `auth-recovery`, `account-security`, `ingest-webhook`, and `admin-push` (new, `verify_jwt = false`).
3. Deploy the Worker `apps/edge-webhooks`.
4. Deploy the web and admin apps by pushing `ROUND_8_HASH`, as above. The security sound, `apps/admin/public/sound/security-alert.mp3`, is in it.
5. Supabase dashboard, Authentication, Hooks, "Before user created": choose the Postgres function `hook_before_user_created`. Without it a blocked address can still make an account.
6. Sign in to Admin once on each device you use, then add your own address and device under Security, Staff allowlist, before `security_auto_block_enabled` goes on.
7. Cloudflare: the steps in [CLOUDFLARE_SECURITY_STEPS.md](CLOUDFLARE_SECURITY_STEPS.md).

Staff sign-in now goes through `auth-sign-in`. The admin app and that function must go out together, and `TURNSTILE_SECRET_KEY` must belong to the same Turnstile widget as the admin app. Each staff member gets one "new device" email at the next sign-in.

**What a WhatsApp reminder costs.** Since 1 October 2026 Meta charges for messages inside the 24-hour window, after 1,000 free delivered ones a month for each business number. This counts every free-form message the app sends, not only reminders. Without a payment method in WhatsApp Manager, only the free ones are delivered. Read the price for Nigeria in Meta's own rate card before the switch goes on. Admin, Health, WhatsApp window shows how many free-form messages went out this month.

**To undo it:** switch the new switches off, put the older web and admin apps, functions and Worker back, then run the rollback files from 563 down to 556. That deletes the security log, the blocks, the staff push devices and the blog's trash and SEO fields.
